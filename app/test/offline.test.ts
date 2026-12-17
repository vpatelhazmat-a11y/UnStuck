import { describe, expect, it } from 'vitest';
import { offlineSort, offlineSplit, starterSteps } from '../src/offline';

describe('offline sorting', () => {
  it('splits, cleans, dedupes and guesses piles', () => {
    const items = offlineSort('pay rent today\n- call mom, call mom; learn piano someday\n\n  ');
    expect(items).toEqual([
      { title: 'Pay rent today', bucket: 'now', energy: 'medium', minutes: null },
      { title: 'Call mom', bucket: 'soon', energy: 'medium', minutes: null },
      { title: 'Learn piano someday', bucket: 'someday', energy: 'medium', minutes: null },
    ]);
  });
});

describe('starter library', () => {
  const firstStep = (title: string) => starterSteps(title, 5)[0];
  it('matches common tasks sensibly', () => {
    expect(firstStep('Do the taxes')).toMatch(/Taxes/);
    expect(firstStep('Reply to Priya about Saturday')).toBe('Open the message');
    expect(firstStep('Book a dentist cleaning')).toMatch(/phone number|booking/);
    expect(firstStep('Renew passport')).toMatch(/official website/);
    expect(firstStep('Clean my bedroom')).toMatch(/window/);
    expect(firstStep('Take the gym bag out of the car')).not.toMatch(/workout clothes/);
    expect(firstStep('Go to the gym')).toMatch(/workout clothes/);
  });
  it('falls back to a gentle generic breakdown', () => {
    expect(starterSteps('Fix the thing with the stuff', 3)[0]).toMatch(/done/);
  });
  it('respects the step-size slider and skips what is done', () => {
    expect(starterSteps('Do the taxes', 1)).toHaveLength(3);
    expect(starterSteps('Do the taxes', 1)[0]).toBe('Make a folder called Taxes');
    expect(starterSteps('Do the taxes', 5)).toHaveLength(9);
    expect(starterSteps('Do the taxes', 5, ['Make a folder called Taxes'])).not.toContain('Make a folder called Taxes');
  });
  it('splits a stuck step into three', () => {
    expect(offlineSplit('Fill in the form')).toHaveLength(3);
  });
});
