import { describe, expect, it } from 'vitest';
import { LOOKS, POND, justGrew, lookById, mayWear, nextThing, pondSvg } from '../src/pond';
import { cardHeadline, cardLine, cardText, wrap } from '../src/share';

describe('the pond', () => {
  it('grows with stones and never loses anything', () => {
    let before = 0;
    for (let life = 0; life <= 1000; life++) {
      const have = POND.filter((p) => pondSvg(life).includes(p.svg)).length;
      expect(have).toBeGreaterThanOrEqual(before);
      before = have;
    }
    expect(before).toBe(POND.length);
  });

  it('says what comes next, and when something has just turned up', () => {
    expect(nextThing(0)?.at).toBe(1);
    expect(nextThing(10)?.at).toBe(25);
    expect(nextThing(5000)).toBeNull();
    expect(justGrew(25)?.name).toBe('a water lily');
    expect(justGrew(26)).toBeNull();
  });
});

describe('looks', () => {
  it('unlocks free ones with stones and Pro ones with Pro', () => {
    for (const l of LOOKS) {
      expect(mayWear(l, 0, true)).toBe(Boolean(l.pro) || l.at === 0);
      expect(mayWear(l, 5000, false)).toBe(!l.pro);
    }
  });

  it('falls back to plain Pip for an unknown look', () => {
    expect(lookById('nope').id).toBe('none');
    expect(new Set(LOOKS.map((l) => l.id)).size).toBe(LOOKS.length);
  });
});

describe('the share card', () => {
  it('leaves the task out unless it was added', () => {
    expect(cardHeadline({ stones: 1, week: false })).toBe('1 stone crossed.');
    expect(cardHeadline({ stones: 12, week: true })).toBe('12 stones this week.');
    expect(cardLine({ done: true })).toBe('The thing I was avoiding is done.');
    expect(cardLine({ done: true, title: 'Do the laundry' })).toBe('“Do the laundry” is done.');
    expect(cardLine({})).toBe('One tiny hop at a time.');
    expect(cardText({ stones: 7, week: false, done: true, look: '' }, 'https://x.test/get')).toBe(
      '7 stones crossed. The thing I was avoiding is done. Pip helped: https://x.test/get',
    );
    expect(cardText({ stones: 7, week: false, look: '' }, '')).not.toContain('Pip helped');
  });

  it('wraps by width and ends a long title with an ellipsis', () => {
    const w = (s: string): number => s.length;
    expect(wrap('one two three', 7, w)).toEqual(['one two', 'three']);
    const long = wrap('a very long name for a task that goes on and on', 10, w, 2);
    expect(long).toHaveLength(2);
    expect(long[1]!.endsWith('…')).toBe(true);
  });
});
