/**
 * Just enough DER and X.509 parsing to verify Apple's App Attest certificate
 * chain with WebCrypto. Strict: anything unexpected throws.
 */

export interface Tlv {
  /** Tag class and number, e.g. 0x30 for SEQUENCE; high tag numbers are folded into (class << 24 | number). */
  tag: number;
  constructed: boolean;
  /** The whole element: header and value. */
  raw: Uint8Array;
  value: Uint8Array;
}

export class DerError extends Error {}

export function readTlv(buf: Uint8Array, offset = 0): { tlv: Tlv; next: number } {
  let p = offset;
  if (p >= buf.length) throw new DerError('DER: unexpected end');
  const first = buf[p++]!;
  const constructed = (first & 0x20) !== 0;
  let tag = first;
  if ((first & 0x1f) === 0x1f) {
    // High tag number form: base-128 digits until the top bit is clear.
    let n = 0;
    for (let i = 0; ; i++) {
      if (p >= buf.length || i > 4) throw new DerError('DER: bad tag');
      const b = buf[p++]!;
      n = (n << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    tag = ((first & 0xe0) << 24) | n;
  }
  if (p >= buf.length) throw new DerError('DER: missing length');
  let len = buf[p++]!;
  if (len & 0x80) {
    const count = len & 0x7f;
    if (count === 0 || count > 4) throw new DerError('DER: unsupported length');
    len = 0;
    for (let i = 0; i < count; i++) {
      if (p >= buf.length) throw new DerError('DER: truncated length');
      len = len * 256 + buf[p++]!;
    }
  }
  const end = p + len;
  if (end > buf.length) throw new DerError('DER: value runs past the end');
  return { tlv: { tag, constructed, raw: buf.subarray(offset, end), value: buf.subarray(p, end) }, next: end };
}

/** All direct children of a constructed element. */
export function children(t: Tlv): Tlv[] {
  if (!t.constructed) throw new DerError('DER: expected a constructed element');
  const out: Tlv[] = [];
  let p = 0;
  while (p < t.value.length) {
    const { tlv, next } = readTlv(t.value, p);
    out.push(tlv);
    p = next;
  }
  return out;
}

export function parseOne(buf: Uint8Array): Tlv {
  const { tlv, next } = readTlv(buf, 0);
  if (next !== buf.length) throw new DerError('DER: trailing bytes');
  return tlv;
}

export function oidToString(v: Uint8Array): string {
  if (!v.length) throw new DerError('DER: empty OID');
  const parts: number[] = [];
  const first = v[0]!;
  parts.push(first < 80 ? Math.floor(first / 40) : 2, first < 80 ? first % 40 : first - 80);
  let n = 0;
  for (let i = 1; i < v.length; i++) {
    n = n * 128 + (v[i]! & 0x7f);
    if (!(v[i]! & 0x80)) {
      parts.push(n);
      n = 0;
    }
  }
  return parts.join('.');
}

function expect(t: Tlv | undefined, tag: number, what: string): Tlv {
  if (!t || t.tag !== tag) throw new DerError(`X.509: expected ${what}`);
  return t;
}

function parseTime(t: Tlv): number {
  const s = new TextDecoder().decode(t.value);
  let m: RegExpExecArray | null;
  if (t.tag === 0x17 && (m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s))) {
    const yy = Number(m[1]);
    return Date.UTC(yy >= 50 ? 1900 + yy : 2000 + yy, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  }
  if (t.tag === 0x18 && (m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s))) {
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  }
  throw new DerError('X.509: bad time');
}

export const OID = {
  ecPublicKey: '1.2.840.10045.2.1',
  p256: '1.2.840.10045.3.1.7',
  p384: '1.3.132.0.34',
  ecdsaSha256: '1.2.840.10045.4.3.2',
  ecdsaSha384: '1.2.840.10045.4.3.3',
  appleNonce: '1.2.840.113635.100.8.2',
} as const;

export interface Certificate {
  tbs: Uint8Array;
  sigAlg: string;
  /** DER-encoded ECDSA signature (SEQUENCE of r, s). */
  signature: Uint8Array;
  spki: Uint8Array;
  curve: 'P-256' | 'P-384';
  /** Uncompressed EC point (0x04 || X || Y). */
  publicKey: Uint8Array;
  notBefore: number;
  notAfter: number;
  extensions: Map<string, Uint8Array>;
}

export function parseCertificate(der: Uint8Array): Certificate {
  const cert = parseOne(der);
  const [tbsT, algT, sigT] = children(expect(cert, 0x30, 'certificate'));
  const tbs = expect(tbsT, 0x30, 'tbsCertificate');
  const sigAlg = oidToString(expect(children(expect(algT, 0x30, 'signature algorithm'))[0], 0x06, 'algorithm OID').value);
  const sigBits = expect(sigT, 0x03, 'signature');
  if (sigBits.value[0] !== 0) throw new DerError('X.509: signature has unused bits');

  const f = children(tbs);
  let i = 0;
  if (f[i]?.tag === 0xa0) i++; // version
  i++; // serial
  i++; // signature algorithm (inside TBS)
  i++; // issuer
  const validity = children(expect(f[i++], 0x30, 'validity'));
  i++; // subject
  const spkiT = expect(f[i++], 0x30, 'subjectPublicKeyInfo');
  const [spkiAlg, spkiKey] = children(spkiT);
  const algParts = children(expect(spkiAlg, 0x30, 'key algorithm'));
  if (oidToString(expect(algParts[0], 0x06, 'key OID').value) !== OID.ecPublicKey) throw new DerError('X.509: not an EC key');
  const curveOid = oidToString(expect(algParts[1], 0x06, 'curve OID').value);
  const curve = curveOid === OID.p256 ? 'P-256' : curveOid === OID.p384 ? 'P-384' : null;
  if (!curve) throw new DerError('X.509: unsupported curve');
  const keyBits = expect(spkiKey, 0x03, 'public key');
  if (keyBits.value[0] !== 0) throw new DerError('X.509: public key has unused bits');

  const extensions = new Map<string, Uint8Array>();
  for (; i < f.length; i++) {
    if (f[i]!.tag !== 0xa3) continue;
    for (const ext of children(expect(children(f[i]!)[0], 0x30, 'extensions'))) {
      const parts = children(expect(ext, 0x30, 'extension'));
      const id = oidToString(expect(parts[0], 0x06, 'extension OID').value);
      const val = expect(parts[parts.length - 1], 0x04, 'extension value');
      extensions.set(id, val.value);
    }
  }

  return {
    tbs: tbs.raw,
    sigAlg,
    signature: sigBits.value.subarray(1),
    spki: spkiT.raw,
    curve,
    publicKey: keyBits.value.subarray(1),
    notBefore: parseTime(validity[0]!),
    notAfter: parseTime(validity[1]!),
    extensions,
  };
}

/** Convert a DER ECDSA signature to the raw r||s form WebCrypto expects. */
export function ecdsaDerToRaw(sig: Uint8Array, size: number): Uint8Array {
  const [r, s] = children(expect(parseOne(sig), 0x30, 'ECDSA signature'));
  const out = new Uint8Array(size * 2);
  for (const [k, part] of [r, s].entries()) {
    let v = expect(part, 0x02, 'ECDSA integer').value;
    while (v.length > size && v[0] === 0) v = v.subarray(1);
    if (v.length > size) throw new DerError('ECDSA: integer too long');
    out.set(v, k * size + (size - v.length));
  }
  return out;
}

export function pemToDer(pem: string): Uint8Array {
  const b64 = pem.replace(/-----(BEGIN|END) [A-Z ]+-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
