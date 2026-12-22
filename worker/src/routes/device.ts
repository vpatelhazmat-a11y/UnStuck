import { validateProof, validateRegisterRequest, type TokenResponse } from '@unstuck/shared';
import { attestationMode, refreshNeedsProof, verifyProof } from '../attest';
import { issueChallenge } from '../attest/challenge';
import { authenticate, burstLimit, tokenSecret, vaultOf, type Ctx } from '../context';
import type { Env } from '../env';
import { HttpError, hasJsonBody, json, readJson } from '../http';
import { TOKEN_TTL_MS, signToken, type TokenClaims } from '../token';

/** Signing a phone up and keeping its token fresh. */

const PROOF_BODY_LIMIT = 32 * 1024;

const ipOf = (c: Ctx): string => c.req.headers.get('cf-connecting-ip') ?? 'unknown';

async function issueToken(env: Env, sub: string, plat: TokenClaims['plat'], now: number): Promise<TokenResponse> {
  const expiresAt = now + TOKEN_TTL_MS;
  return { token: await signToken({ sub, plat, iat: now, exp: expiresAt }, tokenSecret(env)), expiresAt };
}

export async function challenge(c: Ctx): Promise<Response> {
  await burstLimit(c.env.API_RL, `ch:${ipOf(c)}`);
  return json(await issueChallenge(tokenSecret(c.env), c.now));
}

export async function register(c: Ctx): Promise<Response> {
  await burstLimit(c.env.API_RL, `reg:${ipOf(c)}`, 'sign-ups');
  const request = validateRegisterRequest(await readJson(c.req, PROOF_BODY_LIMIT));
  if (!request.ok) throw new HttpError('bad_request', request.message);
  const { deviceId, platform, appVersion, proof } = request.value;

  const mode = attestationMode(c.env);
  const vault = vaultOf(c.env, deviceId);
  if (proof && mode !== 'off') {
    if (proof.kind !== 'attestation') throw new HttpError('bad_request', 'Sign-up needs a full device attestation.');
    const binding = await verifyProof({ env: c.env, secret: tokenSecret(c.env), platform, purpose: 'register', deviceId, proof, binding: null, now: c.now });
    await vault.saveBinding(binding);
    c.log.att = binding.platform;
  } else if (mode === 'required') {
    throw new HttpError('attestation_required', 'This app needs a quick device check before it can use Pip’s AI.');
  }

  await vault.register(platform, appVersion, c.now);
  return json(await issueToken(c.env, deviceId, platform, c.now));
}

export async function refresh(c: Ctx): Promise<Response> {
  const { sub: deviceId, plat: platform } = await authenticate(c, { allowExpired: true });
  await burstLimit(c.env.API_RL, deviceId);

  const vault = vaultOf(c.env, deviceId);
  const binding = await vault.getBinding();
  if (refreshNeedsProof(c.env, platform, binding, c.now)) {
    const body = hasJsonBody(c.req) ? ((await readJson(c.req, PROOF_BODY_LIMIT)) as { proof?: unknown } | null) : null;
    if (body?.proof === undefined) throw new HttpError('attestation_required', 'A quick device check is needed to keep going.');
    const proof = validateProof(body.proof);
    if (!proof.ok) throw new HttpError('bad_request', proof.message);
    const next = await verifyProof({
      env: c.env,
      secret: tokenSecret(c.env),
      platform,
      purpose: 'refresh',
      deviceId,
      proof: proof.value,
      binding,
      now: c.now,
    });
    if (!(await vault.saveBinding(next))) throw new HttpError('attestation_required', 'That device check was already used. Please try again.');
    c.log.att = next.platform;
  }
  return json(await issueToken(c.env, deviceId, platform, c.now));
}
