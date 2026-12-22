import { base64url, utf8 } from './encoding';

const encodePart = (part: object): string => base64url(utf8(JSON.stringify(part)));

/** Builds a signed JSON Web Token. `sign` gets the bytes to sign and returns the raw signature. */
export async function signJwt(header: object, claims: object, sign: (data: Uint8Array) => Promise<ArrayBuffer>): Promise<string> {
  const unsigned = `${encodePart(header)}.${encodePart(claims)}`;
  return `${unsigned}.${base64url(new Uint8Array(await sign(utf8(unsigned))))}`;
}
