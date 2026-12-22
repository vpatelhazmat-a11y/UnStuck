import type { ApiErrorBody, ErrorCode } from '@unstuck/shared';
import { listVar } from './env';

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  too_large: 413,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  rate_limited: 429,
  quota_exceeded: 429,
  ai_disabled: 503,
  ai_unavailable: 503,
  sync_disabled: 503,
  pro_required: 402,
  attestation_required: 403,
  signin_unavailable: 503,
  internal: 500,
};

export const BASE_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

export class HttpError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly extra: { resetAt?: number | null; retryAfter?: number } = {},
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...BASE_HEADERS, ...headers } });
}

export function errorResponse(err: HttpError): Response {
  const body: ApiErrorBody = { error: { code: err.code, message: err.message, ...err.extra } };
  const headers: Record<string, string> = {};
  if (err.extra.retryAfter !== undefined) headers['retry-after'] = String(Math.max(1, Math.ceil(err.extra.retryAfter)));
  return json(body, STATUS[err.code], headers);
}

const JSON_TYPE = /^application\/json\b/i;

/** For endpoints where the body is optional. */
export const hasJsonBody = (req: Request): boolean => JSON_TYPE.test(req.headers.get('content-type') ?? '');

/**
 * Read a JSON body without ever buffering more than `maxBytes`.
 * Rejects wrong content types, oversized bodies and invalid JSON.
 */
export async function readJson(req: Request, maxBytes: number): Promise<unknown> {
  if (!hasJsonBody(req)) throw new HttpError('bad_request', 'Send JSON with content-type application/json.');
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new HttpError('too_large', `Body is larger than ${maxBytes} bytes.`);
  if (!req.body) throw new HttpError('bad_request', 'Missing body.');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new HttpError('too_large', `Body is larger than ${maxBytes} bytes.`);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    throw new HttpError('bad_request', 'Body is not valid JSON.');
  }
}

/* ---------------- CORS ---------------- */

export function allowedOrigin(req: Request, allowList: string): string | null {
  const origin = req.headers.get('origin');
  return origin && listVar(allowList).includes(origin) ? origin : null;
}

export function withCors(res: Response, origin: string | null): Response {
  if (!origin) return res;
  const out = new Response(res.body, res);
  out.headers.set('access-control-allow-origin', origin);
  out.headers.append('vary', 'origin');
  out.headers.set('access-control-expose-headers', 'retry-after');
  return out;
}

export function preflight(origin: string | null): Response {
  if (!origin) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-max-age': '86400',
      vary: 'origin',
    },
  });
}
