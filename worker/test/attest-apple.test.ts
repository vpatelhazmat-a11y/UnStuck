import { describe, expect, it } from 'vitest';
import { verifyAssertion, verifyAttestation } from '../src/attest/apple';
import { decodeCbor } from '../src/attest/cbor';
import { ecdsaDerToRaw, oidToString, parseOne } from '../src/attest/der';
import { AttestError } from '../src/attest/error';
import F from './fixtures/apple-app-attest.json';

const now = Date.parse(F.validAt);
const cfg = { teamId: F.teamId, bundleId: F.bundleId, allowDevelopment: true };

describe('Apple App Attest: genuine attestations', () => {
  it('accepts a real production attestation', async () => {
    const r = await verifyAttestation({
      attestation: F.production.attestation,
      keyId: F.production.keyId,
      clientData: F.production.clientData,
      config: cfg,
      now,
    });
    expect(r).toMatchObject({ keyId: F.production.keyId, environment: 'production' });
    expect(r.spki.length).toBeGreaterThan(80);
  });

  it('accepts a real development attestation only when allowed', async () => {
    const opts = { attestation: F.development.attestation, keyId: F.development.keyId, clientData: F.development.clientData, now };
    expect((await verifyAttestation({ ...opts, config: cfg })).environment).toBe('development');
    await expect(verifyAttestation({ ...opts, config: { ...cfg, allowDevelopment: false } })).rejects.toThrow(/Development keys/);
  });

  it('rejects a different challenge (replay with another nonce)', async () => {
    await expect(
      verifyAttestation({ attestation: F.production.attestation, keyId: F.production.keyId, clientData: 'another challenge', config: cfg, now }),
    ).rejects.toThrow(/Nonce does not match/);
  });

  it('rejects an attestation for a different app', async () => {
    const opts = { attestation: F.production.attestation, keyId: F.production.keyId, clientData: F.production.clientData, now };
    await expect(verifyAttestation({ ...opts, config: { ...cfg, teamId: 'ZZZZZZZZZZ' } })).rejects.toThrow(/different app/);
    await expect(verifyAttestation({ ...opts, config: { ...cfg, bundleId: 'com.example.other' } })).rejects.toThrow(/different app/);
  });

  it('rejects a key id that is not the attested key', async () => {
    await expect(
      verifyAttestation({ attestation: F.production.attestation, keyId: F.development.keyId, clientData: F.production.clientData, config: cfg, now }),
    ).rejects.toThrow(/Key identifier/);
  });

  it('rejects expired certificates', async () => {
    const later = Date.parse('2031-01-01T00:00:00Z');
    await expect(
      verifyAttestation({ attestation: F.production.attestation, keyId: F.production.keyId, clientData: F.production.clientData, config: cfg, now: later }),
    ).rejects.toThrow(/validity period/);
  });

  it('rejects tampering anywhere in the signed parts (certificates and authenticator data)', async () => {
    const raw = Uint8Array.from(atob(F.production.attestation), (c) => c.charCodeAt(0));
    const obj = decodeCbor(raw) as Map<string, unknown>;
    const x5c = (obj.get('attStmt') as Map<string, unknown>).get('x5c') as Uint8Array[];
    const parts = [x5c[0]!, x5c[1]!, obj.get('authData') as Uint8Array];
    let tried = 0;
    for (const part of parts) {
      const start = part.byteOffset - raw.byteOffset;
      const step = Math.max(1, Math.floor(part.length / 25));
      for (let i = start; i < start + part.length; i += step) {
        const t = raw.slice();
        t[i] = t[i]! ^ 0x01;
        tried++;
        await expect(
          verifyAttestation({ attestation: btoa(String.fromCharCode(...t)), keyId: F.production.keyId, clientData: F.production.clientData, config: cfg, now }),
        ).rejects.toBeInstanceOf(AttestError);
      }
    }
    expect(tried).toBeGreaterThan(70);
  });

  it('rejects garbage without crashing', async () => {
    for (const bad of ['', 'not base64!!', btoa('hello'), btoa(String.fromCharCode(0xa1, 0x63, 0x66, 0x6d, 0x74, 0x01))]) {
      await expect(verifyAttestation({ attestation: bad, keyId: F.production.keyId, clientData: 'x', config: cfg, now })).rejects.toBeInstanceOf(AttestError);
    }
  });
});

describe('Apple App Attest: genuine assertion', () => {
  const base = { assertion: F.assertion.assertion, clientData: F.assertion.clientData, spki: F.assertion.spki, config: cfg };

  it('accepts a real assertion and returns its counter', async () => {
    expect(await verifyAssertion({ ...base, previousCounter: 0 })).toEqual({ counter: 1 });
  });

  it('rejects a replayed assertion (counter did not rise)', async () => {
    await expect(verifyAssertion({ ...base, previousCounter: 1 })).rejects.toThrow(/replay/);
  });

  it('rejects a different payload and a different app', async () => {
    await expect(verifyAssertion({ ...base, clientData: `${F.assertion.clientData} `, previousCounter: 0 })).rejects.toThrow(/signature/);
    await expect(verifyAssertion({ ...base, config: { ...cfg, teamId: 'ZZZZZZZZZZ' }, previousCounter: 0 })).rejects.toThrow(/different app/);
  });

  it('rejects an assertion checked against the wrong public key', async () => {
    const other = (
      await verifyAttestation({ attestation: F.production.attestation, keyId: F.production.keyId, clientData: F.production.clientData, config: cfg, now })
    ).spki;
    await expect(verifyAssertion({ ...base, spki: other, previousCounter: 0 })).rejects.toThrow(/signature/);
  });
});

describe('parsers', () => {
  it('decodes OIDs and ECDSA signatures', () => {
    expect(oidToString(new Uint8Array([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x63, 0x64, 0x08, 0x02]))).toBe('1.2.840.113635.100.8.2');
    const sig = new Uint8Array([0x30, 0x08, 0x02, 0x02, 0x00, 0x81, 0x02, 0x02, 0x01, 0x02]);
    expect([...ecdsaDerToRaw(sig, 4)]).toEqual([0, 0, 0, 0x81, 0, 0, 1, 2]);
  });
  it('refuses malformed DER and CBOR', () => {
    expect(() => parseOne(new Uint8Array([0x30, 0x05, 0x01]))).toThrow();
    expect(() => decodeCbor(new Uint8Array([0x5f]))).toThrow();
    expect(() => decodeCbor(new Uint8Array([0x82, 0x01]))).toThrow();
    expect(() => decodeCbor(new Uint8Array([0x01, 0x02]))).toThrow(/trailing/);
  });
});
