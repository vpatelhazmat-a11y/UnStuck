import { describe, expect, it } from 'vitest';
import type { NudgeContext } from '../src/nudge';
import { rng } from '../src/track';
import { ASKS, CLOSERS, CORES, MOMENTS, TITLES, TONES, combinations, compose, fill, type Family } from '../src/nudgeText';

const FAMS = Object.keys(CORES) as Family[];
const ctx = (over: Partial<NudgeContext> = {}): NudgeContext => ({
  focus: { id: 'taxes', title: 'Do my taxes', step: 'open the tax folder' },
  half: { id: 'kitchen', title: 'Clean the kitchen', step: 'load the dishwasher', left: 3 },
  open: 7,
  yesterday: 2,
  week: 9,
  due: { id: 'rent', title: 'Rent form', step: 'find the form', when: 'tomorrow' },
  ...over,
});

/** Words and marks Pip never uses (docs/PIP.md). */
const BANNED = [
  /!/,
  /\bforgot\b/i,
  /\bhaven’t\b/i,
  /\bhaven't\b/i,
  /\bmissed\b/i,
  /\bfail/i,
  /\blazy\b/i,
  /\bshould\b/i,
  /\bstreak\b/i,
  /\bhurry\b/i,
  /\blast chance\b/i,
  /\bproud of you\b/i,
  /\bgood job\b/i,
  /\bdopamine\b/i,
  /\bproductiv/i,
  /\boverdue\b/i,
  /\blate\b/i,
];
const EMOJI = /\p{Extended_Pictographic}/u;

function* everyPart(): Generator<string> {
  for (const t of TONES) {
    yield* TITLES[t];
    yield* CLOSERS[t];
  }
  for (const x of Object.values(MOMENTS)) yield* x;
  for (const f of FAMS) {
    yield* CORES[f];
    yield* ASKS[f];
  }
}

describe('Pip’s nudge library', () => {
  it('follows Pip’s voice in every part', () => {
    for (const p of everyPart()) {
      for (const b of BANNED) expect(p, p).not.toMatch(b);
      expect(p, p).not.toMatch(EMOJI);
      expect(p).toBe(p.trim());
      expect(p.split(/\s+/).length, p).toBeLessThanOrEqual(15);
    }
  });

  it('keeps titles short enough for a Lock Screen', () => {
    for (const x of [...Object.values(TITLES).flat(), ...Object.values(MOMENTS).flat()]) expect(x.length, x).toBeLessThanOrEqual(24);
  });

  it('can make tens of thousands of different nudges', () => {
    expect(combinations()).toBeGreaterThan(50_000);
  });

  it('fills in the real task, step and counts, with singular and plural', () => {
    expect(fill('{step}. That’s the whole next hop.', ctx({ half: null }), 'next')).toBe('Open the tax folder. That’s the whole next hop.');
    expect(fill('{left} to the far shore of {task}.', ctx(), 'half')).toBe('3 stones to the far shore of Clean the kitchen.');
    expect(fill('{left} to go.', ctx({ half: { id: 'x', title: 'x', step: 'y', left: 1 } }), 'half')).toBe('1 stone to go.');
    expect(fill('{n} crossed yesterday.', ctx({ yesterday: 1 }), 'wins')).toBe('1 stone crossed yesterday.');
    expect(fill('{open} in your piles.', ctx(), 'pick')).toBe('7 things in your piles.');
  });

  it('leaves the person’s own words alone, whatever is in them', () => {
    const odd = { id: 'x', title: 'Save $& for {when}', step: 'type {left} and $1' };
    expect(fill('{step} for {task}', ctx({ half: null, focus: odd }), 'next')).toBe('Type {left} and $1 for Save $& for {when}');
  });

  it('shortens very long steps and task names', () => {
    const long = 'call the insurance company about the claim from last spring and ask for the reference number.';
    const out = fill('Next stone: {step}.', ctx({ half: null, focus: { id: 'x', title: 'x', step: long } }), 'next');
    expect(out.length).toBeLessThan(70);
    expect(out).toContain('…');
  });

  it('builds a complete, sensible message for every family and tone', () => {
    const r = rng(7);
    for (const f of FAMS)
      for (const t of TONES)
        for (let i = 0; i < 40; i++) {
          const m = compose(f, t, ctx(), r);
          expect(m.title.length).toBeGreaterThan(0);
          expect(m.body).not.toMatch(/\{|\}/);
          expect(m.body).not.toMatch(/\s{2}|\.\./);
          expect(m.body.length, m.body).toBeLessThanOrEqual(150);
          expect(m.tpl.startsWith(`${f}.`)).toBe(true);
        }
  });

  it('rests wordings seen recently while others are left', () => {
    const r = rng(3);
    const seen = new Set<string>();
    const total = CORES.wins.length * ASKS.wins.length;
    for (let i = 0; i < total; i++) {
      const m = compose('wins', 'calm', ctx(), r, seen);
      expect(seen.has(m.tpl)).toBe(false);
      seen.add(m.tpl);
    }
    // Once every wording has been used, it still makes a message.
    expect(compose('wins', 'calm', ctx(), r, seen).body.length).toBeGreaterThan(0);
  });

  it('names the due task and day, and skips step lines when there is no step', () => {
    const r = rng(11);
    for (let i = 0; i < 60; i++) {
      const m = compose('due', 'plain', ctx({ due: { id: 'rent', title: 'Rent form', step: null, when: 'today' } }), r);
      expect(m.body).toContain('Rent form');
      expect(m.body).toContain('today');
      expect(m.body).not.toContain('Next stone');
    }
  });

  it('uses the person’s own start cue only when there is one, and only for that task', () => {
    const r = rng(2);
    const bodies = (c: NudgeContext): string[] => Array.from({ length: 200 }, () => compose('next', 'plain', c, r).body);
    const focus = { id: 'taxes', title: 'Do my taxes', step: 'open the tax folder', cue: 'after coffee' };
    expect(bodies(ctx({ half: null, focus })).some((b) => b.startsWith('After coffee: open the tax folder.'))).toBe(true);
    expect(bodies(ctx({ focus })).some((b) => b.includes('coffee'))).toBe(false);
    expect(bodies(ctx({ half: null })).some((b) => b.startsWith(':'))).toBe(false);
  });
});
