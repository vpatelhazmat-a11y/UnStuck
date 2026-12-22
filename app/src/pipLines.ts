/** Things Pip says that aren't about a certain task. Her voice is described in docs/PIP.md. */

/** After a crossed stone. */
export const CHEER = [
  'Plip! One stone closer.',
  'Nice hop.',
  'That one counts.',
  'Look at you, crossing a river.',
  'Stone secured.',
  'Wheee.',
  'Tiny step, real progress.',
  'The far shore just got closer.',
];

/** When someone pokes her. */
export const POKE = [
  'Ribbit. That tickles.',
  'Boop received.',
  'I’m Pip. Professional stone-hopper.',
  'Okay okay, back to the river.',
  'You found my secret button.',
  '*happy frog wobble*',
  'Ribbit ribbit. That means “you’ve got this.”',
];

/** Body-double check-ins. Local on purpose: they cost nothing and work offline. `{step}` is filled in when there is one. */
export const BUDDY = [
  'Still here. What’s the very next tiny thing?',
  'Quick check: still on the stone, or did a tab wander off with you? Come on back, no fuss.',
  'You’re doing it. Slow counts.',
  'Stuck? Make the stone smaller. That’s allowed.',
  'Water break? Then one more stone.',
  'Shoulders down, jaw unclenched. Next stone whenever you’re ready.',
  'Hey. You started. That was the hard part.',
  'Still on “{step}”? Two more minutes, then decide.',
  'Just “{step}”. Nothing else needs you right now.',
  'If “{step}” feels big, tap “smaller”. I’ll wait.',
  'Messy progress is still progress.',
  'Halfway through a thing is a real place to be.',
  'You don’t have to feel ready. You just have to touch the next stone.',
  'I’m right here on my lily pad. Keep going.',
  'Brain wandered? Totally normal. Back to “{step}”.',
  'Tiny win check: anything you can tick off?',
];

export function buddyLine(n: number, step: string | null, rand: () => number = Math.random): string {
  const pool = step ? BUDDY : BUDDY.filter((l) => !l.includes('{step}'));
  const line = pool[(n + Math.floor(rand() * 3)) % pool.length] ?? BUDDY[0]!;
  return step ? line.replace('{step}', step) : line;
}
