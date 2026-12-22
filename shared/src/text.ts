/** Cleaning up text, wherever it came from. */

/** Invisible and control characters. The two joiners, U+200C and U+200D, stay: some languages and many emoji need them. */
// oxlint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

/** Collapse whitespace, strip control characters, trim. Anything but text becomes ''. */
export function clean(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(INVISIBLE, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\u200c\u200d]+|[\s\u200c\u200d]+$/g, '');
}

/** Cut to a maximum length on a character boundary (keeps surrogate pairs intact). */
export function cut(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max).join('').trimEnd();
}

/** Words that say nothing about which task it is. */
const FILLER = new Set(
  'a an and the to of for in on at my your our up out off with from into by or do get go make some all any new old one two it its this that these those me be is are was'.split(
    ' ',
  ),
);

/** The words of a title that tell tasks apart. The app matches starters by them, so the script that writes starters uses the same ones. */
export function wordsOf(title: string): string[] {
  const words = title
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !FILLER.has(w));
  return [...new Set(words)];
}
