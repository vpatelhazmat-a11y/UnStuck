/** Optional sign-in with Apple or Google. */

import { NOT_AN_OBJECT, invalid, isObject, type Valid } from './valid.ts';

export type SignInProvider = 'apple' | 'google';

export interface AccountResponse {
  signedIn: boolean;
  provider?: SignInProvider;
  /** When this phone signed in. */
  since?: number;
}

export interface NonceResponse {
  nonce: string;
  expiresAt: number;
}

export interface SignInRequest {
  provider: SignInProvider;
  idToken: string;
  nonce: string;
}

export function validateSignInRequest(body: unknown): Valid<SignInRequest> {
  if (!isObject(body)) return NOT_AN_OBJECT;
  if (body.provider !== 'apple' && body.provider !== 'google') return invalid('Unknown sign-in provider.');
  if (typeof body.idToken !== 'string' || body.idToken.length < 20 || body.idToken.length > 8192) return invalid('Missing sign-in token.');
  if (typeof body.nonce !== 'string' || !/^[A-Za-z0-9_.-]{20,200}$/.test(body.nonce)) return invalid('Missing sign-in nonce.');
  return { ok: true, value: { provider: body.provider, idToken: body.idToken, nonce: body.nonce } };
}
