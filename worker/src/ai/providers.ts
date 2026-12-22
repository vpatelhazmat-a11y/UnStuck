import { AwsClient } from 'aws4fetch';
import type { Env } from '../env';
import { SYSTEM_PROMPT } from './prompts';

export type AiKind = 'sort' | 'breakdown' | 'split';

export interface AiCall {
  kind: AiKind;
  user: string;
  schema: object;
  maxTokens: number;
}

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ProviderOutput {
  json: unknown;
  usage: Usage | null;
}

/**
 * Why a call gave nothing usable:
 * - `busy`: rate limited, overloaded, down or unreachable. Worth another try.
 * - `timeout`: took too long. The person has waited enough, so no second try.
 * - `rejected`: our request was turned away, for example a wrong key.
 * - `garbled`: the model answered, but not in the shape we asked for. Worth another try.
 * - `declined`: the model won't answer this, or can't within the limit. Asking again gives the same.
 */
export type Failure = 'busy' | 'timeout' | 'rejected' | 'garbled' | 'declined';

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly failure: Failure,
  ) {
    super(message);
  }
}

export type Provider = (call: AiCall, signal: AbortSignal) => Promise<ProviderOutput>;

/* ---------------- shared response handling ---------------- */

interface MessagesResponse {
  content?: Array<{ type: string; text?: string }>;
  stop_reason?: string;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
}

/** Pull the JSON object out of a Messages API response. */
export function extractJson(body: MessagesResponse): unknown {
  if (body.stop_reason === 'refusal') throw new ProviderError('Model refused.', 'declined');
  if (body.stop_reason === 'max_tokens') throw new ProviderError('Model output hit max_tokens.', 'declined');
  const text = (body.content ?? [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
    .trim();
  if (!text) throw new ProviderError('Empty model output.', 'garbled');
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new ProviderError('Model output had no JSON object.', 'garbled');
  try {
    return JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    throw new ProviderError('Model output was not valid JSON.', 'garbled');
  }
}

function usageOf(body: MessagesResponse): Usage | null {
  const u = body.usage;
  if (!u) return null;
  return {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
  };
}

function statusError(status: number, where: string): ProviderError {
  const busy = status === 408 || status === 409 || status === 429 || status >= 500;
  return new ProviderError(`${where} answered ${status}.`, busy ? 'busy' : 'rejected');
}

async function send(fetcher: () => Promise<Response>, where: string): Promise<MessagesResponse> {
  let res: Response;
  try {
    res = await fetcher();
  } catch (e) {
    const aborted = e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError');
    throw aborted ? new ProviderError(`${where} timed out.`, 'timeout') : new ProviderError(`${where} could not be reached.`, 'busy');
  }
  if (!res.ok) {
    // Drain the body so the connection can be reused; never log it (it may echo user text).
    await res.body?.cancel();
    throw statusError(res.status, where);
  }
  try {
    return (await res.json()) as MessagesResponse;
  } catch {
    throw new ProviderError(`${where} sent an unreadable response.`, 'busy');
  }
}

/* ---------------- Anthropic (primary) ---------------- */

/** The exact Messages API body. Exported so tests can pin it. */
export function anthropicBody(model: string, call: AiCall): Record<string, unknown> {
  return {
    model,
    max_tokens: call.maxTokens,
    // Thinking is billed as output; sorting and step-writing do not need it.
    thinking: { type: 'disabled' },
    output_config: { effort: 'low', format: { type: 'json_schema', schema: call.schema } },
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: call.user }],
  };
}

export function anthropicProvider(env: Env): Provider | null {
  const key = env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const base = (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
  return async (call, signal) => {
    const body = await send(
      () =>
        fetch(`${base}/v1/messages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify(anthropicBody(env.MODEL, call)),
          signal,
        }),
      'Anthropic',
    );
    return { json: extractJson(body), usage: usageOf(body) };
  };
}

/* ---------------- Amazon Bedrock (fallback) ---------------- */

/**
 * Same model, different cloud, separate rate limits. Structured output is not
 * assumed here, so the schema goes into the message and the result is
 * validated exactly like the primary path.
 */
export function bedrockBody(call: AiCall): Record<string, unknown> {
  return {
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: call.maxTokens,
    thinking: { type: 'disabled' },
    system: [{ type: 'text', text: SYSTEM_PROMPT }],
    messages: [{ role: 'user', content: `${call.user}\n\nReturn only a JSON object matching this JSON schema:\n${JSON.stringify(call.schema)}` }],
  };
}

export function bedrockProvider(env: Env): Provider | null {
  const { AWS_ACCESS_KEY_ID: id, AWS_SECRET_ACCESS_KEY: secret, BEDROCK_REGION: region, BEDROCK_MODEL: model } = env;
  if (!id || !secret || !region || !model) return null;
  const aws = new AwsClient({ accessKeyId: id, secretAccessKey: secret, service: 'bedrock', region });
  const url = `https://bedrock-runtime.${region}.amazonaws.com/model/${encodeURIComponent(model)}/invoke`;
  return async (call, signal) => {
    const body = await send(
      () =>
        aws.fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(bedrockBody(call)),
          signal,
        }),
      'Bedrock',
    );
    return { json: extractJson(body), usage: usageOf(body) };
  };
}
