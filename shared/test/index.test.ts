import { describe, expect, it } from 'vitest';
import {
  LIMITS,
  clean,
  compareVersions,
  cut,
  normalizeSort,
  normalizeSteps,
  validateBreakdownRequest,
  validateCounts,
  validateRegisterRequest,
  validateSignInRequest,
  validateSortRequest,
  validateSplitRequest,
} from '../src/index';

describe('clean and cut', () => {
  it('collapses whitespace and strips control and invisible characters', () => {
    expect(clean('  hi\n\tthere\u0000\u200b  ')).toBe('hi there');
    expect(clean(42)).toBe('');
    expect(clean(undefined)).toBe('');
  });
  it('keeps the joiners that some languages and emoji are built with', () => {
    expect(clean('Email 👩\u200d💻 Sam')).toBe('Email 👩\u200d💻 Sam');
    expect(clean('می\u200cخواهم')).toBe('می\u200cخواهم');
    expect(clean(' \u200d\u200c ')).toBe('');
  });
  it('cuts without splitting emoji', () => {
    expect(cut('ab😀cd', 3)).toBe('ab😀');
    expect(cut('short', 10)).toBe('short');
  });
});

describe('normalizeSort', () => {
  it('keeps valid items and repairs bad fields', () => {
    const r = normalizeSort({
      items: [
        { title: ' Do  the taxes ', bucket: 'now', energy: 'high', minutes: 90.4 },
        { title: 'Call mom', bucket: 'later', energy: 'huge', minutes: -5 },
        { title: 'call MOM', bucket: 'now' },
        { title: '' },
        'nope',
      ],
      concern: true,
    });
    expect(r).toEqual({
      items: [
        { title: 'Do the taxes', bucket: 'now', energy: 'high', minutes: 90 },
        { title: 'Call mom', bucket: 'soon', energy: 'medium', minutes: null },
      ],
      concern: true,
    });
  });
  it('clamps minutes, caps count and title length', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ title: `Task ${i} ${'x'.repeat(200)}`, minutes: 9999 }));
    const r = normalizeSort({ items: many });
    expect(r?.items).toHaveLength(LIMITS.ITEMS_MAX);
    expect(r?.items[0]?.minutes).toBe(LIMITS.MINUTES_MAX);
    expect(Array.from(r!.items[0]!.title).length).toBeLessThanOrEqual(LIMITS.TITLE_MAX);
    expect(r?.concern).toBe(false);
  });
  it('returns null for garbage', () => {
    expect(normalizeSort(null)).toBeNull();
    expect(normalizeSort({ items: 'x' })).toBeNull();
    expect(normalizeSort({ items: [{ title: '   ' }] })).toBeNull();
  });
  it('takes an empty list as an answer: nothing in the text was a task', () => {
    expect(normalizeSort({ items: [], concern: false })).toEqual({ items: [], concern: false });
    expect(normalizeSort({ items: [], concern: true })).toEqual({ items: [], concern: true });
    expect(normalizeSort({ items: [{ title: ' ' }], concern: true })).toEqual({ items: [], concern: true });
  });
  it('treats markup as plain text (rendering escapes it)', () => {
    const r = normalizeSort({ items: [{ title: '<img src=x onerror=alert(1)>' }] });
    expect(r?.items[0]?.title).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('normalizeSteps', () => {
  it('strips numbering and bullets, drops empties, caps count', () => {
    const r = normalizeSteps({ steps: ['1. Open laptop', '- Find the file', '  ', 7, '• Breathe'] });
    expect(r).toEqual({ steps: ['Open laptop', 'Find the file', 'Breathe'], concern: false });
    const many = normalizeSteps({ steps: Array.from({ length: 40 }, (_, i) => `Step ${i}`) }, 5);
    expect(many?.steps).toHaveLength(5);
  });
  it('returns null when nothing is usable', () => {
    expect(normalizeSteps({ steps: [] })).toBeNull();
    expect(normalizeSteps({})).toBeNull();
  });
  it('keeps the crisis flag when there are no steps', () => {
    expect(normalizeSteps({ steps: [], concern: true })).toEqual({ steps: [], concern: true });
  });
});

describe('request validators', () => {
  it('validates sort requests', () => {
    expect(validateSortRequest({ text: 'taxes' })).toEqual({ ok: true, value: { text: 'taxes', existing: [] } });
    expect(validateSortRequest({ text: '  ' }).ok).toBe(false);
    expect(validateSortRequest({ text: 'x'.repeat(LIMITS.DUMP_MAX_CHARS + 1) }).ok).toBe(false);
    expect(validateSortRequest({ text: 'a', existing: 'b' }).ok).toBe(false);
    const ex = validateSortRequest({ text: 'a', existing: Array.from({ length: 100 }, (_, i) => `t${i}`) });
    expect(ex.ok && ex.value.existing?.length).toBe(LIMITS.EXISTING_MAX);
    expect(validateSortRequest([]).ok).toBe(false);
  });
  it('validates breakdown requests with defaults', () => {
    expect(validateBreakdownRequest({ task: 'Do taxes' })).toEqual({ ok: true, value: { task: 'Do taxes', spice: 3, mode: '', done: [] } });
    expect(validateBreakdownRequest({ task: 'x', spice: 9 }).ok).toBe(false);
    expect(validateBreakdownRequest({ task: 'x', mode: 'hacking' }).ok).toBe(false);
    expect(validateBreakdownRequest({ task: '' }).ok).toBe(false);
  });
  it('validates split requests', () => {
    expect(validateSplitRequest({ task: 'a', step: 'b' }).ok).toBe(true);
    expect(validateSplitRequest({ task: 'a' }).ok).toBe(false);
  });
  it('validates register requests', () => {
    expect(validateRegisterRequest({ deviceId: 'abcdefgh1234', platform: 'ios', appVersion: '1.2.3' })).toEqual({
      ok: true,
      value: { deviceId: 'abcdefgh1234', platform: 'ios', appVersion: '1.2.3' },
    });
    expect(validateRegisterRequest({ deviceId: 'short', platform: 'ios' }).ok).toBe(false);
    expect(validateRegisterRequest({ deviceId: 'abcdefgh1234', platform: 'windows' }).ok).toBe(false);
    const v = validateRegisterRequest({ deviceId: 'abcdefgh1234', platform: 'web', appVersion: 'evil<script>' });
    expect(v.ok && v.value.appVersion).toBe('0.0.0');
  });
});

describe('sign-in requests', () => {
  const good = { provider: 'apple', idToken: 'x'.repeat(40), nonce: 'n'.repeat(32) };
  it('takes a token and a nonce from Apple or Google', () => {
    expect(validateSignInRequest(good)).toEqual({ ok: true, value: good });
    expect(validateSignInRequest({ ...good, provider: 'facebook' }).ok).toBe(false);
    expect(validateSignInRequest({ ...good, idToken: 'short' }).ok).toBe(false);
    expect(validateSignInRequest({ ...good, nonce: 'has spaces in it, so no' }).ok).toBe(false);
    expect(validateSignInRequest([good]).ok).toBe(false);
  });
});

describe('anonymous totals', () => {
  const now = Date.parse('2026-06-17T10:00:00Z');
  const on = (day: string) => validateCounts({ stage: 'week1', days: [{ day, add: { stone: 3 }, first: ['stone', 'task'] }] }, now);
  it('keeps known counts only, and "first" only for something counted', () => {
    expect(on('2026-06-17')).toEqual({ ok: true, value: { stage: 'week1', days: [{ day: '2026-06-17', add: { stone: 3 }, first: ['stone'] }] } });
  });
  it('takes the last few days and any time zone, and no others', () => {
    expect(on('2026-06-18').ok).toBe(true);
    expect(on('2026-06-19').ok).toBe(false);
    expect(on('2026-06-13').ok).toBe(true);
    expect(on('2026-06-11').ok).toBe(false);
    expect(on('2026-13-45').ok).toBe(false);
  });
});

describe('compareVersions', () => {
  it('orders versions numerically', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9', '1.0')).toBe(-1);
  });
});
