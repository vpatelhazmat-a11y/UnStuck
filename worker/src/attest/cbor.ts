/**
 * Minimal CBOR decoder for App Attest objects: definite-length maps, arrays,
 * byte and text strings, integers, booleans and null. Anything else throws.
 */

export type Cbor = number | string | boolean | null | Uint8Array | Cbor[] | Map<Cbor, Cbor>;

export class CborError extends Error {}

const MAX_ITEMS = 10_000;

export function decodeCbor(buf: Uint8Array): Cbor {
  let p = 0;
  let budget = MAX_ITEMS;

  const need = (n: number): void => {
    if (p + n > buf.length) throw new CborError('CBOR: unexpected end');
  };
  const arg = (info: number): number => {
    if (info < 24) return info;
    const size = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : 0;
    if (!size) throw new CborError('CBOR: indefinite or reserved length');
    need(size);
    let n = 0;
    for (let i = 0; i < size; i++) n = n * 256 + buf[p++]!;
    if (!Number.isSafeInteger(n)) throw new CborError('CBOR: number too large');
    return n;
  };

  const item = (depth: number): Cbor => {
    if (depth > 16 || --budget < 0) throw new CborError('CBOR: too deep or too large');
    need(1);
    const b = buf[p++]!;
    const major = b >> 5;
    const info = b & 0x1f;
    switch (major) {
      case 0:
        return arg(info);
      case 1:
        return -1 - arg(info);
      case 2: {
        const n = arg(info);
        need(n);
        const v = buf.subarray(p, p + n);
        p += n;
        return v;
      }
      case 3: {
        const n = arg(info);
        need(n);
        const v = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(buf.subarray(p, p + n));
        p += n;
        return v;
      }
      case 4: {
        const n = arg(info);
        const out: Cbor[] = [];
        for (let i = 0; i < n; i++) out.push(item(depth + 1));
        return out;
      }
      case 5: {
        const n = arg(info);
        const out = new Map<Cbor, Cbor>();
        for (let i = 0; i < n; i++) {
          const k = item(depth + 1);
          out.set(k, item(depth + 1));
        }
        return out;
      }
      case 6:
        arg(info);
        return item(depth + 1);
      default:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        throw new CborError('CBOR: unsupported simple value');
    }
  };

  const v = item(0);
  if (p !== buf.length) throw new CborError('CBOR: trailing bytes');
  return v;
}

export function cborMap(v: Cbor): Map<Cbor, Cbor> {
  if (!(v instanceof Map)) throw new CborError('CBOR: expected a map');
  return v;
}

export function cborBytes(v: Cbor | undefined): Uint8Array {
  if (!(v instanceof Uint8Array)) throw new CborError('CBOR: expected bytes');
  return v;
}
