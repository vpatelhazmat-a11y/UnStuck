/**
 * Builds the offline starter library: about 1,000 common tasks, each with a
 * ready-made breakdown, bundled into the app as app/src/starters.json. The
 * app uses it when it's offline, when the AI is down, or when the day's free
 * AI helps are used up.
 *
 * Two Message Batches on Claude Haiku 5.5 (half price, usually done within an
 * hour): first the task titles for each life area, then a breakdown for each.
 * Every answer goes through the same validators as live AI answers.
 * Total cost is well under a dollar.
 *
 *   ant auth login            # or set ANTHROPIC_API_KEY
 *   npm run starters -w worker
 *
 * Safe to stop and re-run: progress (batch ids, titles) is saved in
 * worker/scripts/.starters-state.json, so a re-run picks up where it left off.
 * Delete that file to start over.
 */
import Anthropic from '@anthropic-ai/sdk';
import { LIMITS, clean, cut, normalizeSteps } from '@unstuck/shared';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STEPS_SCHEMA, SYSTEM_PROMPT, breakdownMessage } from '../src/ai/prompts.ts';

const MODEL = 'claude-haiku-5-5';
const STATE = fileURLToPath(new URL('./.starters-state.json', import.meta.url));
const OUT = fileURLToPath(new URL('../../app/src/starters.json', import.meta.url));
const PER_AREA = 20;
const POLL_MS = 60_000;

/** Life areas the library covers. About 50 × 20 tasks ≈ 1,000 after removing duplicates. */
export const AREAS = [
  'cleaning the kitchen',
  'cleaning bathrooms',
  'tidying bedrooms and closets',
  'laundry and clothes care',
  'decluttering and donating',
  'dishes and daily resets',
  'grocery shopping and meal planning',
  'cooking simple meals',
  'household repairs and maintenance',
  'yard, garden and plants',
  'moving house',
  'pets and pet care',
  'car care and errands',
  'paying bills and budgeting',
  'taxes and financial paperwork',
  'banking, insurance and benefits',
  'government forms, IDs and renewals',
  'medical appointments and prescriptions',
  'dental, eye and other check-ups',
  'exercise and getting active',
  'sleep and evening routines',
  'morning routines',
  'personal hygiene and self-care',
  'email and inbox clean-up',
  'phone calls people avoid',
  'texting back friends and family',
  'birthdays, gifts and cards',
  'planning social events',
  'travel planning and packing',
  'job searching and applications',
  'resumes, cover letters and interviews',
  'workplace admin and expenses',
  'meetings and presentations',
  'writing reports and documents',
  'coding and technical work',
  'studying for exams',
  'writing essays and papers',
  'reading and research for school',
  'group projects and school admin',
  'online courses and learning skills',
  'creative writing',
  'art, music and making things',
  'starting a side project',
  'digital clean-up: files, photos and passwords',
  'computer and phone set-up',
  'returns, refunds and customer service',
  'kids, school and family logistics',
  'caring for a parent or relative',
  'holidays and seasonal tasks',
  'volunteering and community',
] as const;

const TITLES_SCHEMA = {
  type: 'object',
  properties: { tasks: { type: 'array', items: { type: 'string' } } },
  required: ['tasks'],
  additionalProperties: false,
} as const;

interface State {
  titlesBatch?: string;
  titles?: string[];
  stepsBatch?: string;
}

export interface Starter {
  title: string;
  /** Lower-case words the app matches against a task title. */
  words: string[];
  steps: string[];
}

const load = (): State => (existsSync(STATE) ? (JSON.parse(readFileSync(STATE, 'utf8')) as State) : {});
const save = (s: State): void => writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n');

/** Words that say nothing about which task it is. Keep in sync with app/src/offline.ts. */
export const STOP = new Set(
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

function titlesPrompt(area: string): string {
  return `List ${PER_AREA} distinct, everyday tasks that people often put off in this area: ${area}.

Each is a short task title as someone would write it on a to-do list: starts with a verb, under 50 characters, specific enough to break into steps (for example "Clean out the fridge", not "Cleaning"). Mix small and large tasks. No numbering, no brand names, no tasks involving medication doses, self-harm or anything unsafe.`;
}

async function waitFor(client: Anthropic, id: string): Promise<void> {
  for (;;) {
    const b = await client.messages.batches.retrieve(id);
    const c = b.request_counts;
    console.log(`  ${b.processing_status}: ${c.succeeded} done, ${c.processing} running, ${c.errored} errored, ${c.expired} expired`);
    if (b.processing_status === 'ended') return;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** The JSON text of a succeeded batch result, or null. */
function jsonOf(result: Anthropic.Messages.Batches.MessageBatchIndividualResponse): unknown {
  if (result.result.type !== 'succeeded') return null;
  const msg = result.result.message;
  if (msg.stop_reason !== 'end_turn') return null;
  const text = msg.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') return null;
  try {
    return JSON.parse(text.text);
  } catch {
    return null;
  }
}

async function makeTitles(client: Anthropic, state: State): Promise<string[]> {
  if (state.titles) return state.titles;
  if (!state.titlesBatch) {
    const batch = await client.messages.batches.create({
      requests: AREAS.map((area, i) => ({
        custom_id: `area-${i}`,
        params: {
          model: MODEL,
          max_tokens: 2000,
          thinking: { type: 'disabled' },
          output_config: { effort: 'low', format: { type: 'json_schema', schema: TITLES_SCHEMA } },
          messages: [{ role: 'user', content: titlesPrompt(area) }],
        },
      })),
    });
    state.titlesBatch = batch.id;
    save(state);
    console.log(`Asked for task titles in ${AREAS.length} areas (batch ${batch.id}).`);
  }
  await waitFor(client, state.titlesBatch);
  const seen = new Set<string>();
  const titles: string[] = [];
  for await (const r of await client.messages.batches.results(state.titlesBatch)) {
    const raw = jsonOf(r) as { tasks?: unknown } | null;
    if (!raw || !Array.isArray(raw.tasks)) continue;
    for (const t of raw.tasks) {
      const title = cut(clean(t), 60);
      const key = wordsOf(title).sort().join(' ');
      if (!title || !key || seen.has(key)) continue;
      seen.add(key);
      titles.push(title.charAt(0).toUpperCase() + title.slice(1));
    }
  }
  state.titles = titles;
  save(state);
  console.log(`Got ${titles.length} distinct task titles.`);
  return titles;
}

async function makeSteps(client: Anthropic, state: State, titles: string[]): Promise<Starter[]> {
  if (!state.stepsBatch) {
    const batch = await client.messages.batches.create({
      requests: titles.map((title, i) => ({
        custom_id: `task-${i}`,
        params: {
          model: MODEL,
          max_tokens: 800,
          thinking: { type: 'disabled' },
          output_config: { effort: 'low', format: { type: 'json_schema', schema: STEPS_SCHEMA } },
          system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
          // Step size 4 (10 to 12 steps): the app trims evenly for smaller sizes.
          messages: [{ role: 'user', content: breakdownMessage({ task: title, spice: 4, mode: '' }) }],
        },
      })),
    });
    state.stepsBatch = batch.id;
    save(state);
    console.log(`Asked for ${titles.length} breakdowns (batch ${batch.id}).`);
  }
  await waitFor(client, state.stepsBatch);
  const out: Starter[] = [];
  let dropped = 0;
  for await (const r of await client.messages.batches.results(state.stepsBatch)) {
    const title = titles[Number(r.custom_id.slice('task-'.length))];
    const steps = normalizeSteps(jsonOf(r));
    const words = title ? wordsOf(title) : [];
    // Drop anything the safety check flagged, too short to help, or unmatchable.
    if (!title || !steps || steps.concern || steps.steps.length < 4 || words.length === 0) {
      dropped++;
      continue;
    }
    out.push({ title, words, steps: steps.steps.slice(0, LIMITS.STEPS_MAX) });
  }
  out.sort((a, b) => a.title.localeCompare(b.title));
  console.log(`Kept ${out.length} breakdowns, dropped ${dropped}.`);
  return out;
}

async function main(): Promise<void> {
  const client = new Anthropic();
  const state = load();
  const titles = await makeTitles(client, state);
  const starters = await makeSteps(client, state, titles);
  writeFileSync(OUT, JSON.stringify({ v: 1, model: MODEL, made: new Date().toISOString().slice(0, 10), starters }) + '\n');
  console.log(`Wrote ${starters.length} starters to app/src/starters.json. Run npm run check, then commit it.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e: unknown) => {
    if (e instanceof Anthropic.AuthenticationError) console.error('Not signed in: run `ant auth login`, or set ANTHROPIC_API_KEY.');
    else if (e instanceof Anthropic.APIConnectionError) console.error(`Couldn't reach the API: ${e.message}`);
    else if (e instanceof Anthropic.APIError) console.error(`API error ${e.status}: ${e.message}`);
    else console.error(e);
    process.exit(1);
  });
}
