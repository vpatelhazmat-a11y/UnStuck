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

export class ProviderError extends Error {
  constructor(
    message: string,
    /** Worth trying again (rate limit, overload, server error, network). */
    public readonly retryable: boolean,
    public readonly status = 0,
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
  if (body.stop_reason === 'refusal') throw new ProviderError('Model refused.', false);
  if (body.stop_reason === 'max_tokens') throw new ProviderError('Model output hit max_tokens.', false);
  const text = (body.content ?? [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
    .trim();
  if (!text) throw new ProviderError('Empty model output.', true);
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new ProviderError('Model output had no JSON object.', true);
  try {
    return JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    throw new ProviderError('Model output was not valid JSON.', true);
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
  const retryable = status === 408 || status === 409 || status === 429 || status === 529 || status >= 500;
  return new ProviderError(`${where} answered ${status}.`, retryable, status);
}

async function send(fetcher: () => Promise<Response>, where: string): Promise<MessagesResponse> {
  let res: Response;
  try {
    res = await fetcher();
  } catch (e) {
    const aborted = e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError');
    throw new ProviderError(aborted ? `${where} timed out.` : `${where} could not be reached.`, true);
  }
  if (!res.ok) {
    // Drain the body so the connection can be reused; never log it (it may echo user text).
    await res.body?.cancel();
    throw statusError(res.status, where);
  }
  try {
    return (await res.json()) as MessagesResponse;
  } catch {
    throw new ProviderError(`${where} sent an unreadable response.`, true);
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

/* ---------------- Mock (local development, tests, load tests) ---------------- */

const NOW_WORDS = /\b(today|tonight|tomorrow|asap|urgent|overdue|due|now|deadline)\b/i;
const SOMEDAY_WORDS = /\b(someday|eventually|one day|maybe|learn|dream|sometime)\b/i;

/**
 * A fake model with predictable answers, so the app and backend can be built
 * and tested without an API key or spend. Special markers drive the tests:
 * `__fail__` fails, `__garbage__` returns non-JSON, `__concern__` raises the flag.
 */
export function mockProvider(): Provider {
  return async (call, signal) => {
    await new Promise((r) => setTimeout(r, 30));
    if (signal.aborted) throw new ProviderError('Mock timed out.', true);
    const text = call.user;
    if (text.includes('__fail__')) throw new ProviderError('Mock failure.', true, 529);
    if (text.includes('__garbage__')) return { json: { nope: true }, usage: null };
    const concern = text.includes('__concern__');
    const pick = (tag: string): string => (text.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? '').trim();
    if (call.kind === 'sort') {
      const items = pick('brain_dump')
        .split(/\n|,|;/)
        .map((s) => s.replace(/__\w+__/g, '').trim())
        .filter(Boolean)
        .map((t) => ({
          title: t.charAt(0).toUpperCase() + t.slice(1),
          bucket: NOW_WORDS.test(t) ? 'now' : SOMEDAY_WORDS.test(t) ? 'someday' : 'soon',
          energy: t.length > 30 ? 'high' : t.length > 15 ? 'medium' : 'low',
          minutes: Math.min(120, 5 + t.length),
        }));
      return { json: { items, concern }, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    }
    if (call.kind === 'split') {
      const step = pick('stuck_step');
      return {
        json: { steps: [`Get ready for: ${step}`, `Do the first minute of: ${step}`, `Finish: ${step}`], concern },
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      };
    }
    const task = pick('task');
    const size =
      Number(text.match(/Size: (\d+)/)?.[1] ?? '') ||
      (text.includes('tiny steps') ? 12 : text.includes('3 to 4') ? 3 : text.includes('5 to 6') ? 5 : text.includes('10 to 12') ? 10 : 7);
    const steps = Array.from({ length: size }, (_, i) => (i === 0 ? `Open what you need for: ${task}` : `Do part ${i + 1} of: ${task}`));
    return { json: { steps, concern }, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  };
}
