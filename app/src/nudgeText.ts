import type { NudgeContext, Subject } from './nudge';
import { plural } from './text';

/**
 * Pip's nudge library. Each notification is built from parts (a title, a
 * line about the real next thing, a small ask, and sometimes a sign-off),
 * so the same person rarely sees the same words twice, and everything still
 * sounds like Pip. Rules from docs/PIP.md apply to every part: short, warm,
 * one small next thing, no guilt, no hype, no exclamation marks, no emoji.
 * test/nudgeText.test.ts checks every combination.
 */

export type Family = 'next' | 'half' | 'pick' | 'wins' | 'dump' | 'back' | 'due' | 'recap';
export type Tone = 'calm' | 'playful' | 'cheer' | 'plain' | 'cosy';
/** When a nudge lands, so its title can fit the day. */
export type Moment = 'morning' | 'midday' | 'afternoon' | 'evening' | 'weekend';
export const TONES: readonly Tone[] = ['calm', 'playful', 'cheer', 'plain', 'cosy'];

export const TITLES: Readonly<Record<Tone, readonly string[]>> = {
  calm: ['Pip here', 'A quiet nudge', 'Hey', 'From Pip', 'One small thing', 'Just a nudge', 'Pip, by the river', 'When you’re ready'],
  playful: ['Ribbit', 'Plip', 'Psst', 'Frog mail', 'Boop', 'A frog says hi', 'Hop hop', 'Lily pad update'],
  cheer: ['You’ve got this', 'Here we hop', 'Hop to it', 'Pip’s cheering', 'Small and mighty', 'One hop away', 'Stone spotted', 'Ready, set, hop'],
  plain: ['Next step', 'Lilypip', 'One thing', 'Quick one', 'Your next stone', 'Today’s one thing', 'Pip’s pick', 'A tiny task'],
  cosy: ['Gentle nudge', 'Hey, you', 'Soft reminder', 'Tiny thought', 'Warm hello', 'A little nudge', 'Pip waves', 'Quietly, from Pip'],
};

/** Titles that only make sense at one time of day. Mixed in with the tone's own. */
export const MOMENTS: Readonly<Record<Moment, readonly string[]>> = {
  morning: ['Morning', 'Sun’s up', 'First hop of the day', 'Morning, from the river'],
  midday: ['Midday hop', 'Lunch-ish', 'Middle of the day'],
  afternoon: ['Afternoon hop', 'Still light out', 'A little afternoon nudge'],
  evening: ['Evening', 'Quiet evening hop', 'Sun’s going down', 'One more, maybe'],
  weekend: ['Weekend pace', 'Slow weekend hop', 'Weekend, no rush'],
};

/** Titles for the Sunday recap. */
const RECAP_TITLES = ['Your week in stones', 'A week of hops', 'Sunday at the river', 'Look what you crossed'];

/** The line about the real thing. {step} {task} {left} {open} {n} are filled in. */
export const CORES: Readonly<Record<Family, readonly string[]>> = {
  next: [
    'Next stone: {step}.',
    'Only this stone: {step}.',
    '{step}. That’s the whole next hop.',
    'The next tiny thing is {step}.',
    'Your next stone is waiting: {step}.',
    'One hop: {step}.',
    '{cue}: {step}.',
  ],
  half: [
    '{task} is part-way across. Next: {step}.',
    '{left} to the far shore of {task}.',
    '{task} is waiting mid-river. Next: {step}.',
    'Halfway is a real place to be. Next on {task}: {step}.',
    'Back to {task}? Next stone: {step}.',
  ],
  pick: [
    'Not sure where to start? I can pick one for you.',
    'Your piles are here when you are.',
    'Can’t choose? Let me pick a stone.',
    'One task, picked by a frog.',
    '{open} in your piles. You only need one.',
  ],
  wins: ['{n} crossed yesterday. That counts.', 'Yesterday: {n} crossed.', 'You crossed {n} yesterday. The river remembers.'],
  dump: [
    'Anything rattling around? Pop it in the notepad.',
    'Head full? Dump it here. Messy is perfect.',
    'If something’s nagging you, write it down. I’ll sort it.',
  ],
  due: [
    '{task} is due {when}.',
    'Heads up: {task} is due {when}.',
    '{task}, due {when}. One stone now makes it lighter.',
    '{task} is due {when}. Next stone: {step}.',
  ],
  recap: ['{week} crossed this week. Every one counts.', 'This week: {week}. The jar looks lovely.', '{week} this week. Come and see the jar.'],
  back: [
    'Your piles are just as you left them.',
    'No catching up needed. Just one stone, whenever.',
    'The river’s still here. So am I.',
    'Starting again counts as much as keeping going.',
    'Fresh start. One tiny stone is plenty.',
  ],
};

const STEP_ASKS = [
  'Just that one.',
  'Five minutes, then you can stop.',
  'Want it smaller?',
  'Tiny is fine.',
  'Start messy.',
  'Two minutes counts.',
  'Nothing else needs you right now.',
  'Stop whenever you like.',
  'Touch it, that’s all.',
  'Big is okay. Start small.',
  'Want to try five minutes?',
  'Even halfway counts.',
  'Slow counts too.',
  'No need to finish it.',
  'You don’t have to feel ready.',
];

const LIGHT_ASKS = [
  'One stone is plenty.',
  'Only if you’ve got a minute.',
  'No rush.',
  'Small is good.',
  'Whenever you’re ready.',
  'One tiny hop?',
  'Five minutes, then decide.',
  'Stopping counts too.',
  'Tiny counts.',
  'Just one.',
];

const RECAP_ASKS = ['Nothing to do. Just a look.', 'Rest counts too.', 'No homework.', 'Have a peek whenever.'];

export const ASKS: Readonly<Record<Family, readonly string[]>> = {
  next: STEP_ASKS,
  half: STEP_ASKS,
  pick: LIGHT_ASKS,
  wins: LIGHT_ASKS,
  dump: LIGHT_ASKS,
  back: LIGHT_ASKS,
  due: STEP_ASKS,
  recap: RECAP_ASKS,
};

/** Optional sign-offs. '' means none. */
export const CLOSERS: Readonly<Record<Tone, readonly string[]>> = {
  calm: ['', 'I’ll be here.', 'No pressure.', 'Easy does it.', 'Breathe first.', 'One at a time.', 'That’s all.'],
  playful: ['', 'Ribbit.', 'Plip.', 'Hop hop.', '*happy frog wobble*', 'Boop.', 'Splash optional.'],
  cheer: ['', 'Hop hop.', 'Tiny wins count.', 'You’ve done harder.', 'Let’s cross.', 'Far shore ahead.', 'We’ve got this.'],
  plain: ['', 'That’s it.', 'Nothing more.', 'One thing.', 'Simple.', 'Keep it small.', 'Done is done.'],
  cosy: ['', 'I’ll wait by the water.', 'I’m on my lily pad.', 'The water’s calm.', 'Go gently.', 'Snacks allowed.', 'Tea first is fine.'],
};

const MAX_STEP = 48;
const MAX_TASK = 32;

function clip(s: string, n: number): string {
  const t = s
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?…]+$/, '');
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`;
}

/** The task a nudge of this kind talks about. */
export const subjectOf = (fam: Family, ctx: NudgeContext): Subject | null => (fam === 'due' ? ctx.due : (ctx.half ?? ctx.focus));

/** Fill a part with the person's own task, step and counts. */
export function fill(text: string, ctx: NudgeContext, fam: Family): string {
  const about = subjectOf(fam, ctx);
  const words: Readonly<Record<string, string>> = {
    task: clip(about?.title ?? '', MAX_TASK),
    step: clip(about?.step ?? '', MAX_STEP),
    cue: clip(ctx.focus?.cue ?? '', MAX_TASK),
    when: ctx.due?.when ?? 'soon',
    left: plural(ctx.half?.left ?? 1, 'stone'),
    open: plural(ctx.open, 'thing'),
    n: plural(ctx.yesterday, 'stone'),
    week: plural(ctx.week, 'stone'),
  };
  // In one pass, so nothing inside the person's own words is ever read as a blank to fill.
  const out = text.replace(/\{(\w+)\}/g, (_, name: string) => words[name] ?? '');
  // A step that starts a sentence gets a capital letter.
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export interface Composed {
  title: string;
  body: string;
  /** Which core and ask, so this wording can rest for a while. */
  tpl: string;
}

const at = <T>(xs: readonly T[], rand: () => number): T => xs[Math.floor(rand() * xs.length) % xs.length]!;

export interface Fit {
  moment?: Moment;
  /** People who drop in for a minute or two get asks that size. */
  brief?: boolean;
}

/** Build one nudge. Wordings in `avoid` are skipped while there are others to use. */
export function compose(fam: Family, tone: Tone, ctx: NudgeContext, rand: () => number, avoid: ReadonlySet<string> = new Set(), fit: Fit = {}): Composed {
  const cores = CORES[fam];
  const asks = ASKS[fam];
  const all: Array<[number, number]> = [];
  for (let c = 0; c < cores.length; c++) for (let a = 0; a < asks.length; a++) all.push([c, a]);
  // A line about the next step needs a step to point at.
  const usable = all.filter(([c, a]) => {
    if (fam === 'due' && !ctx.due?.step && cores[c]!.includes('{step}')) return false;
    // The person's own "when" only fits the task it was written for.
    if (cores[c]!.includes('{cue}') && (!ctx.focus?.cue || (ctx.half && ctx.half.id !== ctx.focus.id))) return false;
    return !(fit.brief && /five minutes/i.test(asks[a]!));
  });
  const fresh = usable.filter(([c, a]) => !avoid.has(`${fam}.${c}.${a}`));
  const [c, a] = at(fresh.length ? fresh : usable, rand);
  const closer = fam === 'recap' || rand() < 0.5 ? '' : at(CLOSERS[tone], rand);
  const body = [fill(cores[c]!, ctx, fam), asks[a]!, closer].filter(Boolean).join(' ');
  const titles = fam === 'recap' ? RECAP_TITLES : fit.moment && rand() < 0.35 ? MOMENTS[fit.moment] : TITLES[tone];
  return { title: at(titles, rand), body, tpl: `${fam}.${c}.${a}` };
}

/** How many different nudges the library can make, before a single task name is added. */
export function combinations(): number {
  let n = 0;
  const moments = Object.values(MOMENTS).reduce((m, x) => m + x.length, 0);
  for (const t of TONES)
    for (const f of Object.keys(CORES) as Family[]) {
      const titles = f === 'recap' ? RECAP_TITLES.length : TITLES[t].length + moments;
      n += titles * CORES[f].length * ASKS[f].length * (f === 'recap' ? 1 : CLOSERS[t].length);
    }
  return n;
}
