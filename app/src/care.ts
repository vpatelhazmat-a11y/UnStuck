/**
 * Words that say someone may be in danger. Pip's AI reads for this itself, so
 * this is only for when it can't be reached. It looks for people writing about
 * themselves, in English, so "Donate to suicide prevention" stays a task.
 */
const SIGNS: readonly RegExp[] = [
  /\b(?:kill|hurt|harm|cut|hang)(?:t?ing)? my ?self\b(?! (?:some|a|off|out|short|loose|shaving|laughing)\b)/,
  /\b(?:end|ending|take|taking) my (?:own )?life\b(?! (?:back|in|to)\b)|\bend(?:ing)? it all\b/,
  /\b(?:want(?:ed)? to|wanna|wish i could) die\b(?! my\b)|\bwish i (?:was|were) dead\b/,
  /\b(?:don't|dont|do not|never|no longer) (?:want to|wanna) (?:be alive|exist|live(?= any ?more\b|\W*$)|be here any ?more|wake up (?:again|any ?more))\b/,
  /\bbetter off (?:dead|without me)\b|\bno (?:reason to live|point in living)\b/,
  /\bsuicidal\b|\bcommit(?:ting)? suicide\b|\bself[- ]?harming\b|\b(?:i|to) self[- ]?harm\b/,
];

export function soundsLikeCrisis(text: string): boolean {
  const plain = text.toLowerCase().replace(/’/g, "'");
  return SIGNS.some((sign) => sign.test(plain));
}
