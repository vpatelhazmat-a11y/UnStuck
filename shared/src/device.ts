/** Signing a phone up, and proving that a request comes from the real app on a real phone. */

import { NOT_AN_OBJECT, invalid, isObject, type Valid } from './valid.ts';

/** IDs used for devices and synced rows. */
export const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Proof that a request comes from the real app on a real device.
 * iOS: `token` is an App Attest attestation (kind 'attestation') or assertion (kind 'assertion').
 * Android: `token` is a Play Integrity token (always kind 'attestation').
 * The device signs the string `unstuck|<purpose>|<deviceId>|<challenge>`.
 */
export interface DeviceProof {
  kind: 'attestation' | 'assertion';
  keyId: string;
  token: string;
  challenge: string;
}

/** The exact string a device signs for a device check. Server and app must agree byte for byte. */
export function clientDataFor(purpose: 'register' | 'refresh', deviceId: string, challenge: string): string {
  return `unstuck|${purpose}|${deviceId}|${challenge}`;
}

export interface RegisterRequest {
  deviceId: string;
  platform: 'ios' | 'android' | 'web';
  appVersion: string;
  proof?: DeviceProof;
}

export interface RefreshRequest {
  proof?: DeviceProof;
}

export interface ChallengeResponse {
  challenge: string;
  expiresAt: number;
}

export interface TokenResponse {
  token: string;
  expiresAt: number;
}

export function validateRegisterRequest(body: unknown): Valid<RegisterRequest> {
  if (!isObject(body)) return NOT_AN_OBJECT;
  if (typeof body.deviceId !== 'string' || !ID_RE.test(body.deviceId)) return invalid('`deviceId` is invalid.');
  const platform = body.platform;
  if (platform !== 'ios' && platform !== 'android' && platform !== 'web') return invalid('`platform` is invalid.');
  const appVersion = typeof body.appVersion === 'string' && /^\d{1,4}(\.\d{1,4}){0,3}$/.test(body.appVersion) ? body.appVersion : '0.0.0';
  if (body.proof === undefined) return { ok: true, value: { deviceId: body.deviceId, platform, appVersion } };
  const proof = validateProof(body.proof);
  if (!proof.ok) return proof;
  return { ok: true, value: { deviceId: body.deviceId, platform, appVersion, proof: proof.value } };
}

export function validateProof(v: unknown): Valid<DeviceProof> {
  if (!isObject(v)) return invalid('`proof` must be an object.');
  if (v.kind !== 'attestation' && v.kind !== 'assertion') return invalid('`proof.kind` is invalid.');
  if (typeof v.keyId !== 'string' || v.keyId.length > 256) return invalid('`proof.keyId` is invalid.');
  if (typeof v.token !== 'string' || !v.token || v.token.length > 16384) return invalid('`proof.token` is invalid.');
  if (typeof v.challenge !== 'string' || v.challenge.length > 256) return invalid('`proof.challenge` is invalid.');
  return { ok: true, value: { kind: v.kind, keyId: v.keyId, token: v.token, challenge: v.challenge } };
}
