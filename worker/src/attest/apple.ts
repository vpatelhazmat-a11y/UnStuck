import { cborBytes, cborMap, decodeCbor } from './cbor';
import { OID, children, ecdsaDerToRaw, parseCertificate, parseOne, pemToDer, type Certificate } from './der';

/**
 * Apple App Attest verification, following Apple's "Validating apps that
 * connect to your server" steps exactly, with WebCrypto only.
 *
 * Tested against genuine Apple attestation and assertion samples.
 */

/**
 * Apple App Attestation Root CA, valid 2020-03-18 to 2045-03-15.
 * SHA-256 fingerprint 1C:B9:82:3B:A2:8B:A6:AD:2D:33:A0:06:94:1D:E2:AE:4F:51:3E:F1:D4:E8:31:B9:F7:E0:FA:7B:62:42:C9:32
 * Source: https://www.apple.com/certificateauthority/Apple_App_Attestation_Root_CA.pem
 */
export const APPLE_APP_ATTEST_ROOT_PEM = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYwJAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwKQXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNaFw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlvbiBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9ybmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdhNbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9auYen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYwCgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijVoyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----`;

const AAGUID_PROD = new Uint8Array([...new TextEncoder().encode('appattest'), 0, 0, 0, 0, 0, 0, 0]);
const AAGUID_DEV = new TextEncoder().encode('appattestdevelop');

export class AttestError extends Error {}

export interface AppleConfig {
  teamId: string;
  bundleId: string;
  /** Accept keys made by development builds run from Xcode. Staging only. */
  allowDevelopment: boolean;
}

export interface AttestedKey {
  /** base64 key identifier, as App Attest reports it. */
  keyId: string;
  /** SubjectPublicKeyInfo (DER, base64) of the device key, for later assertions. */
  spki: string;
  environment: 'production' | 'development';
}

const enc = new TextEncoder();
const sha256 = async (data: Uint8Array): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', data));
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const equal = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
export const b64 = (u: Uint8Array): string => btoa(String.fromCharCode(...u));
export const fromB64 = (s: string): Uint8Array => {
  try {
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  } catch {
    throw new AttestError('Not valid base64.');
  }
};

let rootCert: Certificate | null = null;
const root = (): Certificate => (rootCert ??= parseCertificate(pemToDer(APPLE_APP_ATTEST_ROOT_PEM)));

async function verifySignedBy(cert: Certificate, issuer: Certificate): Promise<boolean> {
  const hash = cert.sigAlg === OID.ecdsaSha256 ? 'SHA-256' : cert.sigAlg === OID.ecdsaSha384 ? 'SHA-384' : null;
  if (!hash) return false;
  try {
    const key = await crypto.subtle.importKey('spki', issuer.spki, { name: 'ECDSA', namedCurve: issuer.curve }, false, ['verify']);
    const size = issuer.curve === 'P-256' ? 32 : 48;
    return await crypto.subtle.verify({ name: 'ECDSA', hash }, key, ecdsaDerToRaw(cert.signature, size), cert.tbs);
  } catch {
    // A malformed key or signature is simply not a valid signature.
    return false;
  }
}

/** Any unexpected failure while reading device data means the proof is invalid, never a server error. */
async function asAttestError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AttestError) throw e;
    throw new AttestError('The device proof could not be read.');
  }
}

const appIdHash = (cfg: AppleConfig): Promise<Uint8Array> => sha256(enc.encode(`${cfg.teamId}.${cfg.bundleId}`));

/**
 * Verify an attestation made with DCAppAttestService.attestKey(keyId, clientDataHash: SHA256(clientData)).
 * Returns the key to store for this device.
 */
export function verifyAttestation(opts: { attestation: string; keyId: string; clientData: string; config: AppleConfig; now?: number }): Promise<AttestedKey> {
  return asAttestError(() => attestationInner(opts));
}

async function attestationInner(opts: { attestation: string; keyId: string; clientData: string; config: AppleConfig; now?: number }): Promise<AttestedKey> {
  const now = opts.now ?? Date.now();
  if (opts.attestation.length > 16384) throw new AttestError('Attestation is too large.');
  let obj: Map<unknown, unknown>;
  try {
    obj = cborMap(decodeCbor(fromB64(opts.attestation))) as Map<unknown, unknown>;
  } catch {
    throw new AttestError('Attestation is not valid CBOR.');
  }
  if (obj.get('fmt') !== 'apple-appattest') throw new AttestError('Not an Apple App Attest object.');
  const attStmt = obj.get('attStmt');
  if (!(attStmt instanceof Map)) throw new AttestError('Missing attStmt.');
  const x5c = attStmt.get('x5c');
  if (!Array.isArray(x5c) || x5c.length !== 2) throw new AttestError('Expected two certificates.');
  const authData = cborBytes(obj.get('authData') as Uint8Array);

  // 1. Certificate chain: leaf <- intermediate <- Apple App Attestation Root CA, all currently valid.
  let leaf: Certificate;
  let intermediate: Certificate;
  try {
    leaf = parseCertificate(cborBytes(x5c[0]));
    intermediate = parseCertificate(cborBytes(x5c[1]));
  } catch {
    throw new AttestError('Certificates could not be read.');
  }
  for (const c of [leaf, intermediate, root()]) {
    if (now < c.notBefore || now > c.notAfter) throw new AttestError('A certificate is outside its validity period.');
  }
  if (!(await verifySignedBy(intermediate, root()))) throw new AttestError('Intermediate certificate is not signed by Apple.');
  if (!(await verifySignedBy(leaf, intermediate))) throw new AttestError('Leaf certificate is not signed by the Apple intermediate.');

  // 2–4. nonce = SHA256(authData || SHA256(clientData)) must equal the leaf's 1.2.840.113635.100.8.2 extension.
  const nonce = await sha256(concat(authData, await sha256(enc.encode(opts.clientData))));
  const ext = leaf.extensions.get(OID.appleNonce);
  if (!ext) throw new AttestError('Missing nonce extension.');
  let embedded: Uint8Array;
  try {
    const tagged = children(parseOne(ext))[0];
    if (!tagged || tagged.tag !== 0xa1) throw new Error();
    const octets = children(tagged)[0];
    if (!octets || octets.tag !== 0x04) throw new Error();
    embedded = octets.value;
  } catch {
    throw new AttestError('Nonce extension could not be read.');
  }
  if (!equal(embedded, nonce)) throw new AttestError('Nonce does not match the challenge.');

  // 5. keyId = SHA256(device public key).
  const keyId = fromB64(opts.keyId);
  if (!equal(await sha256(leaf.publicKey), keyId)) throw new AttestError('Key identifier does not match the certificate.');

  // 6–9. Authenticator data: our App ID, counter 0, App Attest AAGUID, credential id = keyId.
  if (authData.length < 55) throw new AttestError('Authenticator data is too short.');
  if (!equal(authData.subarray(0, 32), await appIdHash(opts.config))) throw new AttestError('Attestation is for a different app.');
  const counter = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
  if (counter !== 0) throw new AttestError('Attestation counter is not zero.');
  const aaguid = authData.subarray(37, 53);
  const environment = equal(aaguid, AAGUID_PROD) ? 'production' : equal(aaguid, AAGUID_DEV) ? 'development' : null;
  if (!environment) throw new AttestError('Unknown App Attest environment.');
  if (environment === 'development' && !opts.config.allowDevelopment) throw new AttestError('Development keys are not accepted here.');
  const credLen = new DataView(authData.buffer, authData.byteOffset + 53, 2).getUint16(0);
  if (!equal(authData.subarray(55, 55 + credLen), keyId)) throw new AttestError('Credential id does not match the key identifier.');

  return { keyId: b64(keyId), spki: b64(leaf.spki), environment };
}

/**
 * Verify an assertion made with DCAppAttestService.generateAssertion(keyId, clientDataHash: SHA256(clientData)).
 * Returns the new counter, which must be stored and must keep rising.
 */
export function verifyAssertion(opts: {
  assertion: string;
  clientData: string;
  spki: string;
  previousCounter: number;
  config: AppleConfig;
}): Promise<{ counter: number }> {
  return asAttestError(() => assertionInner(opts));
}

async function assertionInner(opts: {
  assertion: string;
  clientData: string;
  spki: string;
  previousCounter: number;
  config: AppleConfig;
}): Promise<{ counter: number }> {
  if (opts.assertion.length > 4096) throw new AttestError('Assertion is too large.');
  let signature: Uint8Array;
  let authData: Uint8Array;
  try {
    const obj = cborMap(decodeCbor(fromB64(opts.assertion)));
    signature = cborBytes(obj.get('signature'));
    authData = cborBytes(obj.get('authenticatorData'));
  } catch {
    throw new AttestError('Assertion is not valid CBOR.');
  }
  if (authData.length < 37) throw new AttestError('Authenticator data is too short.');
  const nonce = await sha256(concat(authData, await sha256(enc.encode(opts.clientData))));
  const key = await crypto.subtle.importKey('spki', fromB64(opts.spki), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  let ok = false;
  try {
    ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, ecdsaDerToRaw(signature, 32), nonce);
  } catch {
    ok = false;
  }
  if (!ok) throw new AttestError('Assertion signature is invalid.');
  if (!equal(authData.subarray(0, 32), await appIdHash(opts.config))) throw new AttestError('Assertion is for a different app.');
  const counter = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
  if (counter <= opts.previousCounter) throw new AttestError('Assertion counter did not increase (possible replay).');
  return { counter };
}
