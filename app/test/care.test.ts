import { describe, expect, it } from 'vitest';
import { soundsLikeCrisis } from '../src/care';

describe('words that say someone may be in danger', () => {
  it.each([
    'I want to die',
    'i just wanna die',
    'kill myself',
    'thinking about killing myself',
    'I keep cutting myself',
    'I might hurt myself tonight',
    'end my life',
    'end it all',
    'I don’t want to be alive',
    "I don't want to live",
    'dont want to live anymore',
    'I don’t want to be here any more',
    'everyone is better off without me',
    'feeling suicidal',
    'urge to self-harm',
    'I wish I was dead',
  ])('hears “%s”', (text) => {
    expect(soundsLikeCrisis(text)).toBe(true);
  });

  it.each([
    'Donate to suicide prevention',
    'Cut myself some slack',
    'Kill the weeds',
    'Take my life back',
    'Dye my hair before the party',
    'I want to die my hair',
    'Don’t want to live in this flat, call the agent',
    'Call the vet, the plants are dying',
    'Finish the deadline report or my boss will kill me',
    'Write an essay on self-harm policy',
  ])('leaves “%s” alone', (text) => {
    expect(soundsLikeCrisis(text)).toBe(false);
  });
});
