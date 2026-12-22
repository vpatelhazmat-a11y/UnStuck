/** Small pieces every validator uses. */

import { clean, cut } from './text.ts';

export type Valid<T> = { ok: true; value: T } | { ok: false; message: string };

export const invalid = (message: string): { ok: false; message: string } => ({ ok: false, message });

export const NOT_AN_OBJECT = invalid('Expected a JSON object.');

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Up to `maxItems` cleaned strings. An absent list is empty; anything but a list is null. */
export function textList(v: unknown, maxItems: number, maxChars: number): string[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return null;
  return v
    .map((x) => cut(clean(x), maxChars))
    .filter(Boolean)
    .slice(0, maxItems);
}
