import { validateSignInRequest } from '@unstuck/shared';
import * as account from '../account';
import { authenticate, burstLimit, requireDevice, tokenSecret, type Ctx } from '../context';
import { HttpError, hasJsonBody, json, readJson } from '../http';

/** Optional sign-in with Apple or Google. */

export async function getAccount(c: Ctx): Promise<Response> {
  const { sub: deviceId } = await requireDevice(c);
  return json(await account.accountFor(c.env, deviceId));
}

export async function getNonce(c: Ctx): Promise<Response> {
  const { sub: deviceId } = await requireDevice(c);
  return json(await account.issueNonce(tokenSecret(c.env), deviceId, c.now));
}

export async function signIn(c: Ctx): Promise<Response> {
  const { sub: deviceId } = await authenticate(c);
  await burstLimit(c.env.API_RL, `signin:${deviceId}`, 'sign-in attempts');
  const request = validateSignInRequest(await readJson(c.req, 16 * 1024));
  if (!request.ok) throw new HttpError('bad_request', request.message);
  c.log.prov = request.value.provider;
  return json(await account.signIn(c.env, tokenSecret(c.env), deviceId, request.value, c.now));
}

export async function signOut(c: Ctx): Promise<Response> {
  const { sub: deviceId } = await requireDevice(c);
  await account.signOut(c.env, deviceId);
  return json({ signedIn: false });
}

/** The app may send `{ authorizationCode }` from a fresh Sign in with Apple, so that sign-in can be revoked too. */
export async function deleteAccount(c: Ctx): Promise<Response> {
  const { sub: deviceId } = await requireDevice(c);
  const body = hasJsonBody(c.req) ? ((await readJson(c.req, 4 * 1024)) as { authorizationCode?: unknown } | null) : null;
  const code = body?.authorizationCode;
  const deleted = await account.deleteAccount(c.env, deviceId);
  if (deleted && typeof code === 'string' && /^[A-Za-z0-9._-]{10,1024}$/.test(code)) c.log.revoked = await account.revokeApple(c.env, code, c.now);
  return json({ signedIn: false });
}
