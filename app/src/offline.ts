import { LIMITS, clean, cut, type Bucket, type SortItem, type Spice } from '@unstuck/shared';
import { SPICE_COUNT } from './model';

/**
 * Everything Pip can do without the internet or AI: sorting by simple rules,
 * a library of ready-made breakdowns for common tasks, and a gentle generic
 * breakdown for anything else. Used when offline, when the server is busy,
 * and when the day's AI allowance is used up, so the app never dead-ends.
 */

const NOW_RE =
  /\b(today|tonight|tomorrow|asap|urgent|overdue|due|now|deadline|before (?:mon|tue|wed|thu|fri|sat|sun)\w*|by (?:mon|tue|wed|thu|fri|sat|sun)\w*)\b/i;
const SOMEDAY_RE = /\b(someday|some day|eventually|one day|maybe|learn|dream|sometime|when i have time)\b/i;

export function offlineSort(text: string): SortItem[] {
  const seen = new Set<string>();
  const items: SortItem[] = [];
  for (const raw of text.split(/\n|,|;/)) {
    const t = cut(clean(raw.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '')), LIMITS.TITLE_MAX);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    const bucket: Bucket = NOW_RE.test(t) ? 'now' : SOMEDAY_RE.test(t) ? 'someday' : 'soon';
    items.push({ title: t.charAt(0).toUpperCase() + t.slice(1), bucket, energy: 'medium', minutes: null });
    if (items.length >= LIMITS.ITEMS_MAX) break;
  }
  return items;
}

interface Recipe {
  match: RegExp;
  steps: string[];
}

/** Hand-written starters, most useful first. Each step starts with a verb and is one action. */
export const LIBRARY: Recipe[] = [
  {
    match: /\btax(es)?\b/i,
    steps: [
      'Make a folder called Taxes',
      'Find last year’s return',
      'Download your income forms (W-2, 1099)',
      'Gather receipts for deductions into the folder',
      'Open your tax software or call your preparer',
      'Enter your income forms',
      'Enter deductions and credits',
      'Review the summary for anything odd',
      'Submit and save the confirmation',
    ],
  },
  {
    match: /\blaundry\b|\bwash (the )?clothes\b/i,
    steps: [
      'Carry the laundry basket to the machine',
      'Sort out anything that needs a gentle wash',
      'Load the machine and start it',
      'Set a phone timer for when it finishes',
      'Move everything to the dryer or rack',
      'Fold just the shirts first',
      'Fold the rest',
      'Put one pile away',
      'Put the other piles away',
    ],
  },
  {
    match: /\bdish(es)?\b|\bkitchen\b/i,
    steps: [
      'Clear one spot next to the sink',
      'Put on music or a podcast',
      'Scrape plates into the trash',
      'Load or wash the cups and glasses',
      'Do the plates and bowls',
      'Do the pots and pans',
      'Wipe the counter',
      'Take out the trash if it’s full',
    ],
  },
  {
    match: /\b(clean|tidy)\b.*\b(room|bedroom|apartment|house|flat|space)\b|\b(room|bedroom)\b.*\b(clean|tidy|mess)\b/i,
    steps: [
      'Open a window or a curtain',
      'Grab a trash bag',
      'Pick up all the obvious trash',
      'Gather dishes and take them to the kitchen',
      'Put dirty clothes in the hamper',
      'Make the bed, roughly is fine',
      'Put things back where they live, one surface at a time',
      'Vacuum or sweep the open floor',
      'Take the trash bag out',
    ],
  },
  {
    match: /\bdesk\b|\bdeclutter\b|\bclutter\b/i,
    steps: [
      'Throw out the obvious trash',
      'Take mugs and dishes to the kitchen',
      'Stack all the papers in one pile',
      'Put pens and small things in one container',
      'Wipe the surface',
      'Sort the paper pile into keep, act and recycle',
    ],
  },
  {
    match: /\b(clean|scrub)\b.*\b(bathroom|toilet|shower|tub)\b|\bbathroom\b/i,
    steps: [
      'Gather a cleaner, a cloth and gloves',
      'Clear things off the counter',
      'Spray the sink, shower and toilet',
      'Wipe the sink and counter',
      'Scrub the toilet',
      'Rinse the shower',
      'Wipe the mirror',
      'Put things back on the counter',
    ],
  },
  {
    match: /\bvacuum\b|\bhoover\b|\bmop\b|\bfloors?\b/i,
    steps: [
      'Pick things up off the floor',
      'Plug in the vacuum',
      'Do the room you’re in',
      'Do the hallway',
      'Do one more room',
      'Empty the vacuum and put it away',
    ],
  },
  {
    match: /\b(e-?mails?|inbox)\b/i,
    steps: [
      'Open your inbox',
      'Archive anything that needs no action',
      'Star the ones that need a reply',
      'Reply to the shortest one first',
      'Reply to the next one',
      'Snooze or schedule anything that can wait',
      'Close the inbox',
    ],
  },
  {
    match: /\b(reply|respond|text|message|write back)\b/i,
    steps: ['Open the message', 'Decide your answer in one sentence', 'Type a short reply', 'Read it once', 'Send it'],
  },
  {
    match: /\bcall\b|\bphone\b|\bring\b/i,
    steps: [
      'Find the phone number',
      'Write down the one thing you need to say or ask',
      'Pick a time in the next hour',
      'Make the call',
      'Write down anything they told you',
    ],
  },
  {
    match: /\b(book|schedule|make)\b.*\b(appointment|dentist|doctor|checkup|check-up|cleaning|haircut|vet)\b|\b(dentist|doctor|vet)\b/i,
    steps: [
      'Find the office’s phone number or booking page',
      'Check your calendar for two free times',
      'Call or open the booking page',
      'Book the appointment',
      'Add it to your calendar with a reminder',
    ],
  },
  {
    match: /\bgrocer(y|ies)\b|\bshopping\b|\bsupermarket\b/i,
    steps: [
      'Check the fridge and cupboards',
      'Write the list on your phone',
      'Grab bags and your wallet',
      'Go to the store or open the delivery app',
      'Get everything on the list',
      'Put the cold things away first',
      'Put the rest away',
    ],
  },
  {
    match: /\bcook\b|\bdinner\b|\blunch\b|\bmeal\b/i,
    steps: [
      'Pick one simple recipe',
      'Check you have the ingredients',
      'Get out a pan and a cutting board',
      'Chop what needs chopping',
      'Start cooking',
      'Set the table or grab a plate',
      'Eat',
      'Put leftovers away',
    ],
  },
  {
    match: /\bmeal ?prep\b/i,
    steps: [
      'Pick two easy recipes',
      'Write a shopping list',
      'Buy the ingredients',
      'Cook the first recipe',
      'Cook the second recipe',
      'Portion into containers',
      'Label and refrigerate',
    ],
  },
  {
    match: /\b(bills?|pay|rent|invoice)\b/i,
    steps: [
      'Find the bill or the due date',
      'Log in to the account or banking app',
      'Check the amount',
      'Make the payment',
      'Save the confirmation',
      'Set a reminder for next time',
    ],
  },
  {
    match: /\bbudget\b|\bfinances?\b|\bspending\b/i,
    steps: [
      'Open your banking app',
      'Write down your monthly income',
      'List your fixed bills',
      'Look at last month’s spending',
      'Pick one category to watch',
      'Set a simple limit for it',
    ],
  },
  {
    match: /\b(study|studying|exams?|quiz|revise|revision)\b|\bfor (a|the|my) test\b/i,
    steps: [
      'Put your phone in another room or on Focus',
      'Open your notes for one topic',
      'Skim the headings',
      'Read one section',
      'Write three things you remember without looking',
      'Check them against your notes',
      'Do one practice question',
      'Pick the next topic',
    ],
  },
  {
    match: /\bhomework\b|\bassignment\b|\bworksheet\b/i,
    steps: [
      'Open the assignment',
      'Read the instructions twice',
      'Do the easiest question first',
      'Do the next question',
      'Mark the ones you’re stuck on',
      'Ask or look up the stuck ones',
      'Check it once and hand it in',
    ],
  },
  {
    match: /\b(essay|paper|report|article|blog post|thesis|chapter|draft)\b/i,
    steps: [
      'Open a blank document and give it a title',
      'Write one sentence about the main point',
      'List three things you want to say',
      'Write a messy first paragraph',
      'Write a messy paragraph for each point',
      'Write a short ending',
      'Read it once and fix the worst bits',
      'Save and send or submit',
    ],
  },
  {
    match: /\b(presentation|slides|deck|talk)\b/i,
    steps: [
      'Write the one thing people should remember',
      'List three supporting points',
      'Make a title slide',
      'Make one slide per point',
      'Add one picture or example per slide',
      'Practise out loud once',
      'Fix what felt awkward',
    ],
  },
  {
    match: /\b(resume|cv|job|application|apply)\b/i,
    steps: [
      'Open your current resume',
      'Read the job post and highlight three requirements',
      'Update your summary for this job',
      'Add one achievement that matches each requirement',
      'Check names, dates and contact details',
      'Save as PDF',
      'Submit the application',
    ],
  },
  {
    match: /\b(workout|work out|exercise|yoga|go for a (run|walk)|go running)\b|\bgym\b(?!\s*bag)/i,
    steps: [
      'Put on your workout clothes',
      'Fill a water bottle',
      'Get out the door or onto the mat',
      'Warm up for five minutes',
      'Do the main part',
      'Cool down and stretch',
    ],
  },
  {
    match: /\b(pack|move|moving)\b/i,
    steps: [
      'Get boxes and tape',
      'Pick one room to start',
      'Pack the things you won’t need this week',
      'Label each box with the room',
      'Stack finished boxes by the door',
      'Pick the next room',
    ],
  },
  {
    match: /\bpassport\b|\bform\b|\bpaperwork\b|\brenew\b|\blicen[cs]e\b/i,
    steps: [
      'Find the official website for the form',
      'Check what documents you need',
      'Gather the documents in one place',
      'Fill in the form',
      'Get a photo if one is needed',
      'Pay the fee',
      'Submit it and save the confirmation',
    ],
  },
  {
    match: /\bcar\b|\boil change\b|\bmechanic\b/i,
    steps: [
      'Find the garage’s number or booking page',
      'Pick a time that works',
      'Book it',
      'Add it to your calendar',
      'Clear personal things out of the car',
      'Drop the car off',
    ],
  },
  {
    match: /\bphotos?\b|\bpictures?\b/i,
    steps: [
      'Open your photo app',
      'Pick one month to start',
      'Delete obvious blurry shots and screenshots',
      'Favourite the ones you love',
      'Move the month’s best into an album',
      'Pick the next month',
    ],
  },
];

const GENERIC = [
  'Write one line on what “done” looks like',
  'Gather what you need in one place',
  'Do the smallest first piece, two minutes tops',
  'Do the next small piece',
  'Take a short break',
  'Do the next small piece',
  'Check what’s left and note the next step',
  'Finish the last piece',
  'Put things away and tick it off',
];

/* ---------------- the generated starter library ---------------- */

/** One pre-made breakdown from app/src/starters.json (built by `npm run starters -w worker`). */
export interface Starter {
  title: string;
  words: string[];
  steps: string[];
}

/** Words that say nothing about which task it is. Keep in sync with worker/scripts/starters.ts. */
const STOP = new Set(
  'a an and the to of for in on at my your our up out off with from into by or do get go make some all any new old one two it its this that these those me be is are was'.split(
    ' ',
  ),
);

export function wordsOf(title: string): string[] {
  return [
    ...new Set(
      title
        .toLowerCase()
        .replace(/[’']/g, '')
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2 && !STOP.has(w)),
    ),
  ];
}

let generated: Starter[] = [];

/** Use a set of generated starters (the app loads them in the background at start-up). */
export function useStarters(list: Starter[]): void {
  generated = list.filter((s) => Array.isArray(s.words) && s.words.length > 0 && Array.isArray(s.steps) && s.steps.length > 0);
}

/** Load the bundled library without holding up the first screen. */
export async function loadStarters(): Promise<void> {
  try {
    const mod = (await import('./starters.json')) as { default: { starters?: Starter[] } };
    useStarters(mod.default.starters ?? []);
  } catch {
    /* No library: the hand-written starters and the generic steps still work. */
  }
}

/**
 * The generated starter whose words best cover the task title. Needs at
 * least two shared words (or the starter's only word), and at least half of
 * the starter's words, so "Clean the oven" doesn't get "Clean the garage".
 */
export function findStarter(title: string): Starter | null {
  const have = new Set(wordsOf(title));
  if (have.size === 0) return null;
  let best: Starter | null = null;
  let bestScore = 0;
  for (const s of generated) {
    let hits = 0;
    for (const w of s.words) if (have.has(w)) hits++;
    if (hits === 0) continue;
    if (hits < Math.min(2, s.words.length) || hits * 2 < s.words.length) continue;
    // Prefer more shared words, then the closest-fitting starter.
    const score = hits + hits / (s.words.length + have.size);
    if (score > bestScore) {
      best = s;
      bestScore = score;
    }
  }
  return best;
}

/** Pick a starter breakdown for a task title, sized to the step-size slider. */
export function starterSteps(title: string, spice: Spice, done: string[] = []): string[] {
  const recipe = LIBRARY.find((r) => r.match.test(title));
  const steps = recipe ? recipe.steps : (findStarter(title)?.steps ?? GENERIC);
  const doneSet = new Set(done.map((d) => d.toLowerCase()));
  const fresh = steps.filter((s) => !doneSet.has(s.toLowerCase()));
  const want = SPICE_COUNT[spice];
  if (fresh.length <= want) return fresh.slice();
  // Fewer, bigger steps: keep the first and last and spread the rest evenly.
  const out: string[] = [];
  for (let i = 0; i < want; i++) out.push(fresh[Math.round((i * (fresh.length - 1)) / Math.max(1, want - 1))]!);
  return [...new Set(out)];
}

export function offlineSplit(step: string): string[] {
  const s = cut(step, 80);
  return [`Get set up for “${s}”`, 'Do just the first minute of it', `Keep going with “${s}”, or stop and note where you got to`];
}

export function hasRecipe(title: string): boolean {
  return LIBRARY.some((r) => r.match.test(title)) || findStarter(title) !== null;
}
