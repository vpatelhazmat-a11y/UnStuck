import { describe, expect, it } from 'vitest';
import { INBOX_MAX, readInbox, stepsAfterNext, tickFromOutside } from '../src/inbox';
import type { Task } from '../src/model';

const NOW = new Date(2026, 5, 10, 12).getTime();
const task = (steps: [string, boolean][]): Task => ({
  id: 'a',
  title: 'Taxes',
  bucket: 'now',
  energy: 'low',
  minutes: null,
  steps: steps.map(([t, done]) => ({ t, done, at: done ? 1 : 0 })),
  spice: 3,
  mode: '',
  done: false,
  created: 0,
  touched: 0,
});

describe('reading the inbox', () => {
  it('keeps good notes in time order and drops the rest', () => {
    const ops = readInbox(
      [
        { op: 'tick', at: NOW - 10, task: 'a', step: ' one ' },
        { op: 'add', at: NOW - 50, text: 'buy milk' },
        { op: 'tick', at: NOW, task: '', step: 'x' },
        { op: 'wipe', at: NOW },
        { op: 'later', at: NOW - 5, nid: 3001, task: 'a' },
        { op: 'tonight', at: NOW - 4, nid: 'x' },
        null,
        'nope',
      ],
      NOW,
    );
    expect(ops).toEqual([
      { op: 'add', at: NOW - 50, text: 'buy milk' },
      { op: 'tick', at: NOW - 10, task: 'a', step: 'one' },
      { op: 'later', at: NOW - 5, nid: 3001, task: 'a' },
      { op: 'tonight', at: NOW - 4, nid: 0, task: '' },
    ]);
    expect(readInbox({ op: 'add' }, NOW)).toEqual([]);
    expect(readInbox(undefined, NOW)).toEqual([]);
  });

  it('never dates a stone in the future or years ago, and caps the count and the text', () => {
    const [a, b] = readInbox(
      [
        { op: 'start', at: 0 },
        { op: 'start', at: NOW + 9e9 },
      ],
      NOW,
    );
    expect(a!.at).toBe(NOW - 60 * 864e5);
    expect(b!.at).toBe(NOW);
    expect(
      readInbox(
        Array.from({ length: 500 }, () => ({ op: 'start', at: NOW })),
        NOW,
      ),
    ).toHaveLength(INBOX_MAX);
    const [long] = readInbox([{ op: 'add', at: NOW, text: 'x'.repeat(99_999) }], NOW);
    expect(long!.op === 'add' && long!.text.length).toBe(4000);
  });
});

describe('a tick from outside', () => {
  it('ticks the open step with those words, once', () => {
    const t = task([
      ['one', true],
      ['two', false],
      ['three', false],
    ]);
    const op = { task: 'a', step: 'two', at: NOW - 100 };
    expect(tickFromOutside([t], op)).toBe(t);
    expect(t.steps[1]).toEqual({ t: 'two', done: true, at: NOW - 100 });
    expect(tickFromOutside([t], op)).toBeNull();
  });

  it('leaves a finished, renamed or missing one alone', () => {
    const t = task([['two', false]]);
    expect(tickFromOutside([t], { task: 'a', step: 'gone', at: NOW })).toBeNull();
    expect(tickFromOutside([t], { task: 'b', step: 'two', at: NOW })).toBeNull();
    t.done = true;
    expect(tickFromOutside([t], { task: 'a', step: 'two', at: NOW })).toBeNull();
  });

  it('gives the widget a few steps to move on with', () => {
    const t = task([
      ['one', true],
      ['two', false],
      ['three', false],
      ['four', false],
    ]);
    expect(stepsAfterNext(t)).toEqual(['three', 'four']);
    expect(stepsAfterNext(t, 1)).toEqual(['three']);
  });
});
