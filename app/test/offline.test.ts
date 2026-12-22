import { wordsOf } from '@unstuck/shared';
import { describe, expect, it } from 'vitest';
import { findStarter, offlineSort, offlineSplit, starterSteps, useStarters } from '../src/offline';
import { recipeFor } from '../src/recipes';

describe('offline sorting', () => {
  it('splits, cleans, dedupes and guesses piles', () => {
    const { items } = offlineSort('pay rent today\n- call mom, call mom; learn piano someday\n\n  ');
    expect(items).toEqual([
      { title: 'Pay rent today', bucket: 'now', energy: 'medium', minutes: null },
      { title: 'Call mom', bucket: 'soon', energy: 'medium', minutes: null },
      { title: 'Learn piano someday', bucket: 'someday', energy: 'medium', minutes: null },
    ]);
  });
  it('never makes a task of words about self-harm, and leaves them as they were written', () => {
    const { items, concern, left } = offlineSort('buy milk\n- I want to die, call mom');
    expect(items.map((i) => i.title)).toEqual(['Buy milk', 'Call mom']);
    expect(concern).toBe(true);
    expect(left).toEqual(['- I want to die']);
    expect(offlineSort('buy milk').concern).toBe(false);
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
  it.each([
    ['Meal prep for the week', 'Pick two easy recipes'],
    ['Buy toilet paper', 'Check the fridge and cupboards'],
    ['Email the landlord about the heating', 'Open a new message'],
    ['Clear out my emails', 'Open your inbox'],
    ['Pack for the weekend trip', 'Check the weather where you’re going'],
    ['Pack boxes for the new flat', 'Get boxes and tape'],
    ['Get the car serviced', 'Find the garage’s number or booking page'],
    ['Apply for a new passport', 'Find the official website for the form'],
    ['Finish my history paper', 'Open a blank document and give it a title'],
    ['Phone the bank', 'Find the phone number'],
    ['Give the plumber a call', 'Find the phone number'],
    ['Text Priya back', 'Open the message'],
    ['Do the dishes', 'Clear one spot next to the sink'],
    ['Clean the kitchen', 'Clear one spot next to the sink'],
    ['Scrub the shower', 'Gather a cleaner, a cloth and gloves'],
    ['Mop the kitchen floor', 'Pick things up off the floor'],
    ['Tidy my desk', 'Throw out the obvious trash'],
    ['Pay the electricity bill', 'Find the bill or the due date'],
    ['Pay rent', 'Find the bill or the due date'],
    ['Doctor appointment', 'Find the office’s phone number or booking page'],
    ['Do the food shopping', 'Check the fridge and cupboards'],
    ['Pick up groceries', 'Check the fridge and cupboards'],
    ['Make dinner', 'Pick one simple recipe'],
    ['Finish the report', 'Open a blank document and give it a title'],
    ['Update my resume', 'Open your current resume'],
    ['Apply for a parking permit', 'Find the official website for the form'],
    ['Sort the holiday photos', 'Open your photo app'],
  ])('%s starts with “%s”', (title, first) => {
    expect(firstStep(title)).toBe(first);
  });
  it.each([
    'Talk to Mom',
    'Move money to savings',
    'Choose an engagement ring',
    'Set up my new phone',
    'Compare car insurance',
    'Rent a movie',
    'Pack my gym bag',
    'Buy a kitchen table',
    'Paint the bathroom',
    'Buy a floor lamp',
    'Order vacuum bags',
    'Pick up the vacuum from the shop',
    'Sell my desk',
    'Buy dish soap',
    'Set the exercise bike up',
    'Cancel gym membership',
    'Renew gym membership',
    'Christmas shopping',
    'Get food for the cat',
    'Pay attention in class',
    'Lunch with Sam',
    'Book a table for dinner',
    'Lunch with Bill',
    'Vet the candidates',
    'Make a cleaning schedule',
    'Print photos for Grandma',
    'Read chapter 4',
    'Send the report to Ana',
    'Budget meeting with Ana',
    'Record a voice message',
    'Prepare for the conference call',
    'Resume piano lessons',
    'Moving average spreadsheet',
    'Find my passport',
  ])('doesn’t guess at “%s”', (title) => {
    expect(recipeFor(title)).toBeUndefined();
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

describe('generated starter library', () => {
  const lib = [
    {
      title: 'Clean out the fridge',
      words: wordsOf('Clean out the fridge'),
      steps: ['Grab a bin bag', 'Take everything out', 'Wipe the shelves', 'Put back what is good'],
    },
    { title: 'Clean the garage', words: wordsOf('Clean the garage'), steps: ['Open the garage door', 'Pick one corner'] },
    { title: 'Plan a picnic', words: wordsOf('Plan a picnic'), steps: ['Pick a park', 'Text two friends'] },
  ];

  it('drops filler words when matching', () => {
    expect(wordsOf('Clean out the fridge, finally!')).toEqual(['clean', 'fridge', 'finally']);
  });

  it('uses the closest generated starter', () => {
    useStarters(lib);
    expect(starterSteps('clean the fridge before Friday', 5)[0]).toBe('Grab a bin bag');
    expect(starterSteps('Plan the picnic for Sunday', 5)[0]).toBe('Pick a park');
  });

  it('needs more than one shared word, so loose matches fall back to generic steps', () => {
    useStarters(lib);
    expect(findStarter('Clean the oven')).toBeNull();
    expect(starterSteps('Clean the oven', 3)[0]).toMatch(/done/);
  });

  it('keeps hand-written starters first', () => {
    useStarters([{ title: 'Do the taxes', words: ['taxes'], steps: ['Something else'] }]);
    expect(starterSteps('Do the taxes', 5)[0]).toBe('Make a folder called Taxes');
  });

  it('ignores malformed entries', () => {
    useStarters([
      { title: 'x', words: [], steps: ['a'] },
      { title: 'y', words: ['oven'], steps: [] },
    ] as never);
    expect(findStarter('oven')).toBeNull();
  });
});
