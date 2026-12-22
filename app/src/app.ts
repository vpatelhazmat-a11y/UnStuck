import { LIMITS, clean, compareVersions, cut, type Energy, type Mode, type Spice, type SortItem, type CountMetric } from '@unstuck/shared';
import { Account } from './account';
import { Api, ApiError } from './api';
import { deviceCheck } from './devicecheck';
import { $, $$, esc, reducedMotion, sleep } from './dom';
import {
  BUCKET_INFO,
  CHEER,
  DAY,
  dayString,
  daysUntil,
  dueFromText,
  dueLabel,
  isDay,
  ENERGY_LABEL,
  POKE,
  SPICE_COUNT,
  SPICE_LABEL,
  buddyLine,
  newId,
  pickTask,
  resumeCandidate,
  pruneDone,
  reviveTasks,
  sampleTasks,
  whenLabel,
  winsData,
  winsText,
  type Task,
} from './model';
import { loadStarters, offlineSort, offlineSplit, starterSteps } from './offline';
import {
  SignInCanceled,
  adoptLiveTimer,
  clearWidgets,
  hideLiveTimer,
  nativeSignIn,
  publishWidgets,
  showLiveTimer,
  signInProvider,
  syncedSecret,
  type WidgetTask,
  notificationStatus,
  quietNotifications,
  onInbox,
  requestReview,
  scrollCheck,
  shareImage,
  takeInbox,
} from './native';
import { answer, bump, freshCounts, mayAskCounts, report, reviveCounts, settleReport, type Counts } from './counts';
import { readInbox, stepsAfterNext, tickFromOutside } from './inbox';
import { notify, type NotifyAction } from './notify';
import { LOOKS, justGrew, lookById, mayWear, nextThing, pondSvg } from './pond';
import { cardText, drawCard, type WinCard } from './share';
import {
  SLOTS,
  commit,
  noteActivity,
  noteOpened,
  noteVisit,
  plan as planNudges,
  reviveState,
  settle,
  shouldAsk,
  tonight,
  type NudgeContext,
  type NudgeState,
} from './nudge';
import { countStone, mayAskReview, mayOffer, recapWeek, reviveMoments, weekStart, type Moments } from './moments';
import { StoreError, createStore, type Plan, type Store } from './purchases';
import { secrets } from './secrets';
import { SyncCodeError, Syncer } from './sync';
import { buzz, hideNativeSplash, onAppState, onBackButton, onOpenUrl, platform, setStatusBar } from './platform';
import { chime, fanfare, plip, setSoundEnabled, soundEnabled, squeak, tone, riverSound, unlockAudio } from './sound';
import { REPEATS, isOpen, repeatValue, resting, spawnNext, toRepeat, unspawn, wakeLabel } from './routine';
import * as store from './storage';
import { blob, layout, pipPos, trailPath, type Layout, type Point } from './track';

declare const __APP_VERSION__: string;

const NS = 'http://www.w3.org/2000/svg';
const reduce = reducedMotion();
const now = (): number => Date.now();

/* ---------------- state ---------------- */

const S: { tasks: Task[]; sample: boolean; focus: string | null } = { tasks: [], sample: false, focus: null };
let api: Api;
let shop: Store;
/** AI switched off by the server's remote config. */
let aiPaused = false;
/** Pro, as the store (instant) or the server (authoritative for AI limits) sees it. */
const PRO = { store: false, server: false };
const isPro = (): boolean => PRO.store || PRO.server;

const byId = (id: string | null): Task | null => (id ? (S.tasks.find((t) => t.id === id) ?? null) : null);
const aiAvailable = (): boolean => api.enabled && !aiPaused;

function persist(): void {
  if (S.sample) return;
  store.set('tasks', S.tasks);
  store.set('used', true);
  syncer?.changed();
  publishWidgetsNow();
  scheduleNudges();
}

function save(t: Task, opts: RenderOpts = {}): void {
  t.touched = now();
  persist();
  renderAll(opts);
}

function dropSample(): void {
  if (!S.sample) return;
  S.tasks = [];
  S.sample = false;
  S.focus = null;
  store.set('used', true);
  refreshSaveStatus();
}

function setFocus(id: string | null): void {
  const changed = S.focus !== id;
  S.focus = id;
  if (!S.sample) store.set('focus', id);
  if (changed && (T.run || T.left < T.total)) timerSide();
  else if (changed) publishWidgetsNow();
}

function refreshSaveStatus(): void {
  let text = S.sample ? 'Sample, not saved' : 'Saved on this device';
  if (!S.sample && syncer?.on) {
    const st = syncer.status;
    text = st.busy ? 'Backing up…' : st.problem ? 'Saved on this device · backup waiting' : st.lastOk ? 'Saved and backed up' : 'Saved on this device';
  }
  $('#saveSt').textContent = text;
}

/* ---------------- sound button ---------------- */

function drawSound(): void {
  const on = soundEnabled();
  const b = $('#soundBtn');
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Sound on' : 'Sound off';
  $('#soundWave').style.display = on ? '' : 'none';
  $<HTMLInputElement>('#stSound').checked = on;
}

/* ---------------- AI with graceful fallbacks ---------------- */

function quotaNote(): string {
  const q = api.quota;
  if (!aiAvailable() || !q || !q.limit) return '';
  if (q.remaining <= 0) return 'Pip’s AI help is used up for now; it refills over the day.';
  return `${q.remaining} AI ${q.remaining === 1 ? 'help' : 'helps'} left today.`;
}

/** A mouse or trackpad means a real keyboard is likely; phones never see the shortcut. */
const hasKeyboard = matchMedia('(hover: hover) and (pointer: fine)').matches;

function drawQuota(): void {
  const base = aiAvailable()
    ? `One thought per line or comma.${hasKeyboard ? ' Ctrl+Enter works too.' : ''}`
    : 'Pip’s AI is offline, so sorting uses simple rules on your phone.';
  const q = quotaNote();
  $('#dumpNote').textContent = q ? `${base} ${q}` : base;
}

/** Explain a failed AI call in one gentle line, and say what happens instead. */
function explainFallback(e: unknown, instead: string): void {
  rough = true;
  const kind = e instanceof ApiError ? e.kind : 'error';
  const lead =
    kind === 'quota'
      ? 'That’s today’s AI help used up (it refills over the day).'
      : kind === 'offline'
        ? 'You’re offline.'
        : kind === 'rate'
          ? 'Pip needs a short breather.'
          : kind === 'off'
            ? 'Pip’s AI isn’t switched on in this version.'
            : 'Pip’s AI is having a moment.';
  if (kind === 'quota' && !isPro()) toast(`${lead} ${instead}`, () => void openPaywall('Out of AI helps for today? Pro gives you 60 a day.'), 'Go Pro');
  else toast(`${lead} ${instead}`);
}

let careShown = false;
function maybeCare(concern: boolean): void {
  if (!concern || careShown) return;
  careShown = true;
  rough = true;
  openSheet($('#careOv'), $('#careClose'));
}

/* ---------------- brain dump ---------------- */

let sorting = false;

async function sortDump(ev: Event): Promise<void> {
  ev.preventDefault();
  if (sorting) return;
  const box = $<HTMLTextAreaElement>('#dumpText');
  const text = box.value.trim();
  if (!offlineSort(text).length) {
    box.focus();
    say('Pop anything in the notepad first. Messy is perfect.');
    return;
  }
  if (text.length > LIMITS.DUMP_MAX_CHARS) {
    toast(`That’s a big dump. Sort the first ${LIMITS.DUMP_MAX_CHARS.toLocaleString()} characters, then the rest.`);
    return;
  }
  sorting = true;
  const btn = $<HTMLButtonElement>('#sortBtn');
  btn.disabled = true;
  btn.textContent = 'Sorting';
  btn.classList.add('busy');
  let items: SortItem[] | null = null;
  let usedAi = false;
  let concern = false;
  if (aiAvailable()) {
    say('Reading your brain dump… give me a second.', { ttl: 30000 });
    $$('#board .cards').forEach((c) => c.insertAdjacentHTML('afterbegin', '<div class="skel"></div>'));
    const existing = (S.sample ? [] : S.tasks.filter((t) => !t.done)).map((t) => t.title).slice(0, LIMITS.EXISTING_MAX);
    try {
      const r = await api.sort({ text, existing });
      items = r.items;
      concern = r.concern;
      usedAi = true;
    } catch (e) {
      explainFallback(e, 'Sorted with simple rules instead.');
    }
  }
  if (!items || !items.length) items = offlineSort(text);
  const from = box.getBoundingClientRect();
  const fresh = addItems(items);
  tally('dump');
  persist();
  box.value = '';
  btn.disabled = false;
  btn.textContent = 'Sort it into piles';
  btn.classList.remove('busy');
  sorting = false;
  renderAll();
  drawQuota();
  void flyIn(fresh, from);
  if (!fresh.length) {
    say('All of that is already in your piles. Tap one and we’ll cross it together.');
    maybeCare(concern);
    return;
  }
  const dated = fresh.filter((id) => byId(id)?.due).length;
  const withDue = !dated ? '' : dated < fresh.length ? `, ${dated} with a due date` : dated === 1 ? ', with a due date' : ', all with due dates';
  say(
    `Sorted ${fresh.length} ${fresh.length === 1 ? 'thing' : 'things'} into piles${withDue}. ${usedAi ? 'Tap one and we’ll cross it together.' : 'Move any of them to the pile that fits.'}`,
  );
  maybeCare(concern);
}

/** Put sorted items in the piles, skipping any already there. Gives back the new tasks' ids. */
function addItems(items: readonly SortItem[]): string[] {
  dropSample();
  const have = new Set(S.tasks.filter((t) => !t.done).map((t) => sameTitle(t.title)));
  const fresh: string[] = [];
  for (const it of items) {
    const key = sameTitle(it.title);
    if (have.has(key)) continue;
    have.add(key);
    const due = dueFromText(it.title, now());
    const t: Task = {
      id: newId(),
      title: it.title,
      bucket: it.bucket,
      energy: it.energy,
      minutes: it.minutes,
      steps: [],
      spice: 3,
      mode: '',
      done: false,
      created: now(),
      touched: now(),
      ...(due ? { due } : {}),
    };
    S.tasks.push(t);
    fresh.push(t.id);
  }
  return fresh;
}

/** Titles that differ only in case, spacing or end punctuation are the same task. */
function sameTitle(t: string): string {
  return t
    .toLowerCase()
    .replace(/[\s.!?…]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function flyIn(ids: string[], from: DOMRect): Promise<void> {
  if (reduce || !ids.length) return;
  $('#piles').scrollIntoView({ behavior: 'smooth', block: 'start' });
  await sleep(420);
  ids.forEach((id, i) => {
    const el = document.querySelector<HTMLElement>(`.card[data-id="${CSS.escape(id)}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = Math.max(-260, Math.min(260, from.left + from.width / 2 - (r.left + r.width / 2)));
    const dy = -180 - Math.random() * 80;
    el.animate(
      [
        { transform: `translate(${dx}px,${dy}px) scale(.55) rotate(${(Math.random() * 30 - 15).toFixed(0)}deg)`, opacity: 0 },
        { opacity: 1, offset: 0.4 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 800, delay: i * 90, easing: 'cubic-bezier(.2,.9,.25,1.15)', fill: 'backwards' },
    );
  });
}

/* ---------------- break it down ---------------- */

let breaking = false;

async function breakDown(t: Task, idx: number | null = null): Promise<void> {
  if (breaking) return;
  breaking = true;
  const whole = idx === null;
  const btn = $<HTMLButtonElement>('#fBreak');
  if (whole) {
    btn.disabled = true;
    btn.textContent = 'Cracking';
    btn.classList.add('busy');
    crackBoulder(true);
    say('Cracking it into stones…', { ttl: 30000 });
    const fs = $('#fSteps');
    $$('.nosteps', fs).forEach((x) => x.remove());
    fs.insertAdjacentHTML('beforeend', '<li class="skelrow"></li><li class="skelrow"></li><li class="skelrow"></li>');
  }
  const done = t.steps.filter((s) => s.done).map((s) => s.t);
  const target = whole ? '' : t.steps[idx]!.t;
  let steps: string[] | null = null;
  let concern = false;
  let viaAi = false;
  if (aiAvailable()) {
    try {
      const r = whole ? await api.breakdown({ task: t.title, spice: t.spice, mode: t.mode, done }) : await api.split({ task: t.title, step: target });
      steps = r.steps;
      concern = r.concern;
      viaAi = true;
    } catch (e) {
      explainFallback(e, whole ? 'Here’s a starter set you can edit.' : 'Here’s a simple split.');
    }
  }
  if (!steps) steps = whole ? starterSteps(t.title, t.spice, done) : offlineSplit(target);

  // The task may have been deleted or changed while we waited.
  const live = byId(t.id);
  if (live && steps.length) {
    const fresh = steps.map((x) => ({ t: cut(x, LIMITS.STEP_MAX), done: false, at: 0 }));
    if (whole) live.steps = [...live.steps.filter((s) => s.done), ...fresh];
    else {
      // Steps may have moved meanwhile (a tick on a widget, a sync), so find it again by its words.
      const i = live.steps.findIndex((s) => !s.done && s.t === target);
      if (i >= 0) live.steps.splice(i, 1, ...fresh);
    }
    crackBoulder(false);
    tally('breakdown');
    save(live, { pop: true });
    const n = live.steps.findIndex((s) => !s.done);
    if (whole && n >= 0)
      say(
        `${live.steps.length} stones across. ${viaAi ? '' : 'Starter set, so change anything that doesn’t fit. '}Only look at stone ${n + 1}: ${live.steps[n]!.t}`,
      );
    else if (!whole) say('Made that one smaller. Hop hop.');
    plip();
  } else crackBoulder(false);
  if (whole) {
    btn.disabled = false;
    btn.classList.remove('busy');
    $$('.skelrow').forEach((x) => x.remove());
  }
  breaking = false;
  renderPlan();
  drawQuota();
  maybeCare(concern);
}

/* ---------------- the track ---------------- */

const trackEl = $('#track');
const tr = $<SVGSVGElement>('#tr');
const G = { W: 0, small: false, lift: 0 };
let liftQueued = false;
let hopping = false;
let lastHopTo: Point | null = null;
const PK = (): number => (G.small ? 0.8 : 1);

interface RenderOpts {
  just?: number;
  pop?: boolean;
}

function drawTrack(t: Task | null, L: Layout, opts: RenderOpts = {}): void {
  let path = '';
  let stones = '';
  let flag = '';
  if (t && !t.steps.length) {
    const x = L.W / 2;
    const y = L.start.y + 4;
    const rx = G.small ? 70 : 92;
    const ry = rx * 0.62;
    path = `<path class="path" d="M${L.start.x} ${L.start.y + 10} L${(x - rx - 10).toFixed(1)} ${y + 6} M${(x + rx + 10).toFixed(1)} ${y + 6} L${L.end.x} ${L.end.y + 10}"/>`;
    stones = `<g class="boulder" id="boulder"><ellipse cx="${x}" cy="${(y + ry * 0.7).toFixed(1)}" rx="${(rx * 1.02).toFixed(1)}" ry="${(ry * 0.3).toFixed(1)}" fill="rgba(10,18,90,.35)"/><path class="bb" d="${blob(x, y, rx, ry, 7, 9, 0.09)}"/><path class="crack" d="M${(x - rx * 0.08).toFixed(1)} ${(y - ry * 0.95).toFixed(1)} l${(rx * 0.12).toFixed(1)} ${(ry * 0.35).toFixed(1)} l-${(rx * 0.16).toFixed(1)} ${(ry * 0.3).toFixed(1)} l${(rx * 0.1).toFixed(1)} ${(ry * 0.42).toFixed(1)}"/><text x="${x}" y="${(y + ry * 0.28).toFixed(1)}">tap to crack</text></g>`;
  } else if (t) {
    path = `<path class="path" d="${trailPath([L.start, ...L.st, L.end], L)}"/>`;
    const next = L.st.findIndex((o) => !o.done);
    stones = L.st
      .map((o, i) => {
        const rx = o.r * 1.14;
        const ry = o.r * 0.74;
        const fs = Math.min(17, o.r * 0.68);
        const mark = o.done
          ? `<path class="ck" d="M${(o.x - rx * 0.32).toFixed(1)} ${o.y.toFixed(1)} l${(rx * 0.22).toFixed(1)} ${(ry * 0.34).toFixed(1)} l${(rx * 0.44).toFixed(1)} -${(ry * 0.62).toFixed(1)}"/>`
          : `<text x="${o.x.toFixed(1)}" y="${(o.y + 1).toFixed(1)}" style="font-size:${fs.toFixed(0)}px">${i + 1}</text>`;
        const anim =
          opts.pop && !reduce
            ? ` style="transform-box:fill-box;transform-origin:center;animation:boing .5s ${(i * 0.05).toFixed(2)}s cubic-bezier(.3,1.6,.5,1) backwards"`
            : '';
        return `<g class="stone${o.done ? ' done' : ''}${opts.just === i ? ' just' : ''}" data-i="${i}"${anim}><title>${esc(t.steps[i]!.t)}</title><ellipse class="sh" cx="${o.x.toFixed(1)}" cy="${(o.y + ry * 0.45).toFixed(1)}" rx="${(rx * 1.02).toFixed(1)}" ry="${(ry * 0.8).toFixed(1)}"/><path class="sb" d="${blob(o.x, o.y, rx, ry, i * 7 + 1)}"/>${i === next ? `<ellipse class="ring" cx="${o.x.toFixed(1)}" cy="${o.y.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}"/>` : ''}${mark}</g>`;
      })
      .join('');
  }
  if (t) {
    const won = t.steps.length > 0 && t.steps.every((s) => s.done);
    const fx = L.end.x;
    const fy = L.end.y + 10;
    flag = `<g class="flag${won ? ' won' : ''}"><line class="po" x1="${fx}" y1="${fy}" x2="${fx}" y2="${fy - 50}"/><path class="fl" d="M${fx} ${fy - 50} l30 9 l-30 9z"/></g>`;
  }
  $('#pathG').innerHTML = path;
  $('#stonesG').innerHTML = stones;
  $('#flagG').innerHTML = flag;
}

function crackBoulder(on: boolean): void {
  document.getElementById('boulder')?.classList.toggle('cracking', on);
}

const focusSteps = (): Task['steps'] | null => byId(S.focus)?.steps ?? null;
const currentPip = (): Point => pipPos(focusSteps(), G.W, G.lift);

function placePip(p: Point): void {
  $('#pip').style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) scale(${PK()})`;
  placeBubble(p);
}

function placeBubble(p: Point): void {
  const b = $('#bubble');
  const bw = b.offsetWidth || 260;
  const bh = b.offsetHeight || 70;
  const off = tr.getBoundingClientRect().top - trackEl.getBoundingClientRect().top || 0;
  const top = off + p.y - 54 * PK() - 10;
  const steps = focusSteps();
  const pts = steps ? layout(steps, G.W, G.lift).st.filter((o) => !o.done) : [];
  let left = 8;
  let best = 1e9;
  for (const c of [p.x - 40, p.x - bw + 40, p.x - bw / 2]) {
    const l = Math.max(8, Math.min(G.W - bw - 8, c));
    const hit = pts.filter((o) => o.x > l - o.r && o.x < l + bw + o.r && o.y + off > top - bh - o.r && o.y + off < top + o.r).length;
    if (hit < best) {
      best = hit;
      left = l;
    }
  }
  b.style.left = `${left}px`;
  b.style.top = `${top}px`;
  b.style.setProperty('--tx', `${Math.max(22, Math.min(bw - 22, p.x - left))}px`);
  fitBubble(b, top, bh);
}

/**
 * Never let Pip's bubble cover the task title or the "Next" line: if it would,
 * lower the river just enough to make room, and raise it again when the
 * bubble gets smaller or goes away.
 */
function fitBubble(b: HTMLElement, anchorTop: number, bh: number): void {
  const headBottom = $('#focus .fhead').getBoundingClientRect().bottom;
  const bubbleTop = trackEl.getBoundingClientRect().top + anchorTop - bh;
  const overlap = b.hidden ? -Infinity : headBottom + 10 - bubbleTop;
  let want = G.lift;
  if (overlap > 0) want = Math.min(260, G.lift + Math.ceil(overlap));
  else if (G.lift > 0 && overlap < -24) want = Math.max(0, G.lift + Math.ceil(overlap) + 10);
  if (Math.abs(want - G.lift) < 3 || liftQueued) return;
  liftQueued = true;
  requestAnimationFrame(() => {
    liftQueued = false;
    G.lift = want;
    renderTrack();
  });
}

function renderTrack(opts: RenderOpts = {}): void {
  G.W = trackEl.clientWidth || 600;
  G.small = G.W < 560;
  const t = byId(S.focus);
  const L = layout(t ? t.steps : null, G.W, G.lift);
  tr.setAttribute('viewBox', `0 0 ${G.W} ${L.H.toFixed(0)}`);
  tr.style.height = `${L.H.toFixed(0)}px`;
  drawTrack(t, L, opts);
  if (!hopping) placePip(currentPip());
  $('#sTitle').textContent = t ? t.title : 'Nothing picked yet';
  const n = t ? t.steps.length : 0;
  const d = t ? t.steps.filter((s) => s.done).length : 0;
  const meta = $('#sMeta');
  if (!t) meta.textContent = 'Pick something to cross.';
  else {
    const bucket = BUCKET_INFO.find((b) => b.k === t.bucket)!;
    meta.innerHTML = `<span class="tag${t.bucket === 'now' ? ' hot' : ''}">${bucket.n}</span><span class="tag">${ENERGY_LABEL[t.energy]}</span><span class="tag num">${!n ? 'No stones yet' : d === n ? `All ${n} stones crossed` : `Stone ${d + 1} of ${n}`}</span>${t.minutes ? `<span>about ${t.minutes} min</span>` : ''}`;
  }
  const nx = $('#sNext');
  const ns = t?.steps.find((s) => !s.done);
  nx.hidden = !t;
  if (t)
    nx.innerHTML = ns
      ? `<span class="mk">Next</span>${esc(ns.t)}`
      : n
        ? '<span class="mk">Done</span>Every stone crossed. Tick the task off.'
        : '<span class="mk">First</span>Crack it into stones, or add the tiniest first step.';
  if (!bubbleLock) say(bubbleDefault(t), { quiet: true });
}

/* ---------------- Pip’s speech bubble ---------------- */

type Say = { txt: string; act: [string, () => void] | null } | string | null;
let bubbleLock: ReturnType<typeof setTimeout> | 0 = 0;
let bubbleAct: (() => void) | null = null;

/** Pip's first words to someone new, with the one thing worth doing next. */
function hello(): Say {
  return { txt: 'Hi, I’m Pip. These tasks are just a sample. What’s on your mind?', act: ['Start a brain dump', goDump] };
}

function goDump(): void {
  $('#dumpP').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  setTimeout(() => $('#dumpText').focus({ preventScroll: true }), reduce ? 0 : 400);
}

function bubbleDefault(t: Task | null): Say {
  if (!t) return { txt: 'Hi, I’m Pip. Pick something from your piles and we’ll cross it together.', act: ['Pick for me', () => openPick()] };
  if (!t.steps.length) return null;
  if (!t.steps.some((s) => !s.done)) return { txt: 'We made it across! Tick the whole task when you’re ready.', act: ['Tick the task', () => finishTask(t)] };
  return S.sample ? hello() : null;
}

function say(m: Say, o: { quiet?: boolean; ttl?: number } = {}): void {
  const b = $('#bubble');
  if (!m) {
    b.hidden = true;
    if (G.lift) fitBubble(b, 0, 0);
    return;
  }
  b.hidden = false;
  const msg = typeof m === 'string' ? { txt: m, act: null } : m;
  $('#bTxt').textContent = msg.txt;
  if (sitting() && !o.quiet) $('#sitSay').textContent = msg.txt;
  const a = $<HTMLButtonElement>('#bAct');
  bubbleAct = msg.act ? msg.act[1] : null;
  a.hidden = !msg.act;
  if (msg.act) a.textContent = msg.act[0];
  if (!o.quiet) {
    b.classList.remove('fresh');
    void b.offsetWidth;
    b.classList.add('fresh');
    if (bubbleLock) clearTimeout(bubbleLock);
    bubbleLock = setTimeout(() => {
      bubbleLock = 0;
      renderTrack();
    }, o.ttl ?? 7000);
  }
  if (G.W) placeBubble(hopping ? (lastHopTo ?? currentPip()) : currentPip());
}

/* ---------------- hopping ---------------- */

function hop(from: Point, to: Point): Promise<void> {
  return new Promise((res) => {
    lastHopTo = to;
    if (reduce || (Math.abs(from.x - to.x) < 1 && Math.abs(from.y - to.y) < 1)) {
      hopping = false;
      placePip(to);
      res();
      return;
    }
    hopping = true;
    const kf: Keyframe[] = [];
    const N = 16;
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const h = Math.max(30, Math.min(110, dist * 0.55));
    const k = PK();
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const x = from.x + (to.x - from.x) * u;
      const y = from.y + (to.y - from.y) * u - Math.sin(Math.PI * u) * h;
      const sq = i === 0 ? 0.84 : i === N ? 0.86 : 1;
      kf.push({ transform: `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${(k * (2 - sq)).toFixed(3)},${(k * sq).toFixed(3)})` });
    }
    const a = $('#pip').animate(kf, { duration: Math.min(820, 360 + dist * 1.3), easing: 'ease-in-out' });
    placeBubble(to);
    a.onfinish = () => {
      hopping = false;
      placePip(to);
      ring(to);
      res();
    };
    a.oncancel = a.onfinish;
  });
}

function ring(p: Point): void {
  if (reduce) return;
  const e = document.createElementNS(NS, 'ellipse');
  e.setAttribute('cx', String(p.x));
  e.setAttribute('cy', String(p.y + 2));
  e.setAttribute('rx', '24');
  e.setAttribute('ry', '9');
  e.setAttribute('fill', 'none');
  e.setAttribute('stroke-width', '3');
  e.style.stroke = 'var(--lemon)';
  e.style.transformBox = 'fill-box';
  e.style.transformOrigin = 'center';
  $('#ringsG').appendChild(e);
  e.animate(
    [
      { transform: 'scale(.6)', opacity: 1 },
      { transform: 'scale(2)', opacity: 0 },
    ],
    { duration: 700, easing: 'cubic-bezier(.2,.7,.3,1)' },
  ).onfinish = () => e.remove();
}

/* ---------------- timer dial ---------------- */

const T = { total: 300, left: 300, end: 0, run: false, done: false, iv: 0 as ReturnType<typeof setInterval> | 0 };
const fmt = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function drawDial(): void {
  let s = '';
  for (let i = 0; i < 12; i++) s += `<rect x="-4.5" y="-112" width="9" height="17" rx="4.5" transform="rotate(${i * 30})"/>`;
  $('#rays').innerHTML = s;
  updateSun();
}

function updateSun(): void {
  const C = 2 * Math.PI * 78;
  const a = $('#arc');
  a.setAttribute('stroke-dasharray', C.toFixed(1));
  a.setAttribute('stroke-dashoffset', (C * (T.left / T.total)).toFixed(1));
  $('#tTime').textContent = fmt(T.left);
  $('#rays').classList.toggle('spin', T.run);
  $('#tTime').classList.toggle('urgent', T.run && T.left <= 10);
  if (sitting()) $('#sitTime').textContent = fmt(T.left);
}

function drawTimerBtns(): void {
  $('#tMain').textContent = T.run ? 'Pause' : T.done ? 'Another 5 minutes' : T.left < T.total ? 'Keep going' : 'Start 5 minutes';
  $('#tPlus').hidden = !T.run;
  $('#tReset').hidden = !(T.left < T.total || T.done);
  const t = byId(S.focus);
  const n = t?.steps.find((s) => !s.done);
  $('#tMsg').textContent = T.run
    ? 'Only the next stone. Nothing else exists.'
    : T.done
      ? 'Five minutes done. Keep going or stop. Both count.'
      : T.left < T.total
        ? 'Paused. Pick it back up when you can.'
        : !t
          ? 'Pick a task, then start the clock.'
          : n
            ? `Five minutes on “${n.t}”. Stopping after counts.`
            : 'Just five minutes. Stopping after counts.';
  drawSit();
}

function tick(): void {
  T.left = Math.max(0, Math.ceil((T.end - now()) / 1000));
  updateSun();
  if (T.left <= 0) {
    if (T.iv) clearInterval(T.iv);
    T.iv = 0;
    T.run = false;
    T.done = true;
    chime();
    buzz('alarm');
    const sb = $('#sun');
    sb.classList.remove('flash');
    void sb.offsetWidth;
    sb.classList.add('flash');
    say('Five minutes, done. Keep going, or stop here. Both count.', { ttl: 12000 });
    drawTimerBtns();
    updateSun();
    timerSide();
  }
}

/* ---------------- theme ---------------- */

let dark = false;
/** Until someone picks light or dark themselves, the app follows their phone. */
const systemDark = matchMedia('(prefers-color-scheme: dark)');

function applyTheme(): void {
  document.documentElement.classList.toggle('dark', dark);
  const b = $('#themeBtn');
  b.setAttribute('aria-pressed', String(dark));
  b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  b.title = dark ? 'Light mode' : 'Dark mode';
  $('#themeMoon').style.display = dark ? 'none' : '';
  $('#themeSun').style.display = dark ? '' : 'none';
  $<HTMLInputElement>('#stDark').checked = dark;
  setStatusBar(dark);
}

/* ---------------- small effects ---------------- */

function segPill(): void {
  const on = document.querySelector<HTMLElement>('#fBucket button.on');
  const p = document.querySelector<HTMLElement>('.segpill');
  if (on && p && on.offsetWidth) {
    p.style.left = `${on.offsetLeft}px`;
    p.style.width = `${on.offsetWidth}px`;
  }
}

function swapIn(): void {
  if (reduce) return;
  for (const el of [$('#focus'), $('#plan')]) {
    el.classList.remove('swap');
    void el.offsetWidth;
    el.classList.add('swap');
  }
  setTimeout(() => {
    $('#focus').classList.remove('swap');
    $('#plan').classList.remove('swap');
  }, 900);
}

function celebrate(t: Task): void {
  if (reduce) return;
  const c = $('#cele');
  $('#celeT').textContent = t.title;
  c.hidden = false;
  void c.offsetWidth;
  c.classList.add('on');
  buzz('success');
  const close = (): void => {
    c.classList.remove('on');
    setTimeout(() => {
      c.hidden = true;
    }, 560);
    c.removeEventListener('click', close);
  };
  c.addEventListener('click', close);
  setTimeout(close, 2300);
}

function splash(): void {
  let seen = false;
  try {
    seen = sessionStorage.getItem('unstuck.splash') === '1';
  } catch {
    /* private mode */
  }
  const blocks = $$('.hero>.blk,.work>.blk,.piles');
  const stagger = (): void =>
    blocks.forEach((b, i) => {
      b.style.setProperty('--d', `${i * 0.07}s`);
      b.classList.add('enter');
      setTimeout(() => b.classList.remove('enter'), 1400);
    });
  if (reduce) return;
  if (seen) {
    stagger();
    return;
  }
  try {
    sessionStorage.setItem('unstuck.splash', '1');
  } catch {
    /* ignore */
  }
  const s = $('#splash');
  s.hidden = false;
  const end = (): void => {
    if (s.classList.contains('out')) return;
    s.classList.add('out');
    stagger();
    setTimeout(() => {
      s.hidden = true;
    }, 700);
  };
  s.addEventListener('click', end);
  setTimeout(end, 1500);
}

/* ---------------- steps ---------------- */

async function toggleStep(t: Task, i: number): Promise<void> {
  const s = t.steps[i];
  if (!s || hopping) return;
  const from = currentPip();
  s.done = !s.done;
  s.at = s.done ? now() : 0;
  const to = currentPip();
  if (s.done) {
    plip();
    buzz('tick');
    stoneCrossed();
  }
  const today = countStone(M, now(), s.done ? 1 : -1);
  saveMoments();
  hopping = true;
  save(t, s.done ? { just: i } : {});
  hopping = false;
  const li = document.querySelector(`#fSteps li[data-i="${i}"]`);
  if (li && s.done) li.classList.add('popped');
  await hop(from, to);
  const left = t.steps.filter((x) => !x.done).length;
  const grew = s.done && !S.sample ? justGrew(M.life) : null;
  if (s.done && !left) {
    fanfare();
    bigBurst();
    const txt = grew
      ? `We made it across, and Pip’s pond has something new: ${grew.name}. Tick the whole task when you’re ready.`
      : 'We made it across! Tick the whole task when you’re ready.';
    say({ txt, act: ['Tick the task', () => finishTask(t)] }, { ttl: 12000 });
  } else if (s.done) {
    const n = t.steps.find((x) => !x.done);
    if (grew) say({ txt: `Plip! Pip’s pond has something new: ${grew.name}.`, act: ['Have a look', () => openWins()] }, { ttl: 9000 });
    else say(CHEER[Math.floor(Math.random() * CHEER.length)]! + (n ? ` Next: ${n.t}` : ''), { ttl: 6000 });
    if (today === 3) setTimeout(offerPro, 6500);
  } else renderTrack();
}

/* ---------------- plan panel ---------------- */

function drawSpice(): void {
  const input = $<HTMLInputElement>('#fSpice');
  const v = Number(input.value) as Spice;
  const n = SPICE_COUNT[v];
  const w = 132 / n;
  const r = Math.max(2.5, Math.min(12, w / 2 - 2));
  let o = '';
  for (let i = 0; i < n; i++) o += `<circle cx="${(w * i + w / 2).toFixed(1)}" cy="${(28 - r).toFixed(1)}" r="${r.toFixed(1)}"/>`;
  $('#peb').innerHTML = o;
  $('#spiceName').textContent = SPICE_LABEL[v];
  input.setAttribute('aria-valuetext', SPICE_LABEL[v]);
  input.style.setProperty('--fill', `${((v - 1) / 4) * 100}%`);
}

function renderPlan(): void {
  const t = byId(S.focus);
  $('#fEmpty').hidden = Boolean(t);
  $('#fBody').hidden = !t;
  $('#planSub').textContent = t ? (t.steps.length ? `${t.steps.filter((s) => s.done).length} of ${t.steps.length} stones` : 'no stones yet') : '';
  if (!t) return;
  const ti = $<HTMLInputElement>('#fTitle');
  if (document.activeElement !== ti) ti.value = t.title;
  $$('#fBucket button').forEach((b) => {
    b.classList.toggle('on', b.dataset.b === t.bucket);
    b.setAttribute('aria-pressed', String(b.dataset.b === t.bucket));
  });
  requestAnimationFrame(segPill);
  $<HTMLSelectElement>('#fEnergy').value = t.energy;
  $<HTMLInputElement>('#fDue').value = t.due ?? '';
  $<HTMLSelectElement>('#fRepeat').value = repeatValue(t.repeat);
  const cue = $<HTMLInputElement>('#fCue');
  if (document.activeElement !== cue) cue.value = t.cue ?? '';
  $<HTMLInputElement>('#fSpice').value = String(t.spice);
  $<HTMLSelectElement>('#fMode').value = t.mode;
  drawSpice();
  const next = t.steps.findIndex((s) => !s.done);
  const canSplit = aiAvailable();
  $('#fSteps').innerHTML = t.steps.length
    ? t.steps
        .map(
          (s, i) =>
            `<li class="${s.done ? 'done' : ''}${i === next ? ' next' : ''}" data-i="${i}"><button class="chk" data-a="chk" aria-label="${s.done ? 'Untick' : 'Tick'} step ${i + 1}">${s.done ? '<svg class="ckm" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 12.5l3.8 3.8L17.5 9"/></svg>' : i + 1}</button><span class="st"><span class="sx">${esc(s.t)}</span></span>${canSplit ? `<button class="mini split" data-a="split" title="Split this step into tinier ones" aria-label="Make step ${i + 1} smaller">smaller</button>` : ''}<button class="mini" data-a="del" aria-label="Remove step ${i + 1}">✕</button></li>`,
        )
        .join('')
    : '<li class="nosteps">No stones yet. Break it down, or add the tiniest first step yourself.</li>';
  const fb = $<HTMLButtonElement>('#fBreak');
  if (!fb.disabled) fb.textContent = t.steps.some((s) => !s.done) ? 'Re-break the rest' : 'Break it down';
}

function finishTask(t: Task): void {
  if (t.done) return;
  fanfare();
  bigBurst();
  celebrate(t);
  t.done = true;
  t.doneAt = now();
  tally('task');
  stoneCrossed();
  setFocus(null);
  const next = S.sample ? null : spawnNext(S.tasks, t, now());
  if (!t.steps.length) countStone(M, now());
  saveMoments();
  save(t);
  setTimeout(() => void maybeAskReview(), 4500);
  // Sharing is offered after a proper river, and waits in the jar once it's been passed up twice.
  const offerShare = !S.sample && t.steps.length >= 3 && M.shy < 2;
  if (offerShare) M.shy++;
  say(
    {
      txt: next
        ? `“${t.title}” is done. It rests now and comes back ${wakeLabel(next.wake!, now())}.`
        : `“${t.title}” is done. That’s a big pebble for the jar.`,
      act: offerShare ? ['Show someone', () => openShare({ stones: t.steps.length, week: false, done: true }, t.title)] : ['See the jar', () => openWins()],
    },
    { ttl: 8000 },
  );
  toast(`Done: ${t.title}`, () => {
    t.done = false;
    delete t.doneAt;
    if (!t.steps.length) countStone(M, now(), -1);
    saveMoments();
    unspawn(S.tasks, t, now());
    setFocus(t.id);
    save(t);
  });
}

/* ---------------- piles ---------------- */

const repeatName = (r: number[]): string => REPEATS.find((x) => x.v === repeatValue(r))?.n ?? 'Repeats';

function tagsHtml(t: Task): string {
  const tags: string[] = [];
  if (t.repeat) tags.push(`<span class="duetag"><span aria-hidden="true">↻ </span>${esc(repeatName(t.repeat))}</span>`);
  if (t.due) tags.push(`<span class="duetag${daysUntil(t.due, now()) <= 1 ? ' soon' : ''}">${esc(dueLabel(t.due, now()))}</span>`);
  return tags.length ? `<span class="tags">${tags.join('')}</span>` : '';
}

/** The day the piles were last drawn for. */
let shownDay = '';

function renderBoard(): void {
  shownDay = dayString(now());
  $('#sampleNote').hidden = !S.sample;
  $('#board').innerHTML = BUCKET_INFO.map((b) => {
    const list = S.tasks.filter((t) => isOpen(t, now()) && t.bucket === b.k);
    const cards = list.length
      ? list
          .map((t) => {
            const n = t.steps.length;
            const d = t.steps.filter((s) => s.done).length;
            return `<article class="card${S.focus === t.id ? ' on' : ''}" data-id="${esc(t.id)}"><button class="tick" data-act="done" aria-label="Mark ${esc(t.title)} done" title="Mark done"></button><button class="open" data-act="open"><span class="t">${esc(t.title)}</span><span class="meta"><span class="en ${t.energy}" aria-hidden="true"><b></b><b></b><b></b></span>${ENERGY_LABEL[t.energy]}${t.minutes ? ` · ~${t.minutes} min` : ''}</span>${tagsHtml(t)}${n ? `<span class="bar" role="img" aria-label="${d} of ${n} steps done"><b style="width:${Math.round((d / n) * 100)}%"></b></span>` : ''}</button></article>`;
          })
          .join('')
      : `<p class="empty">${b.k === 'now' ? 'Nothing urgent. Lovely.' : b.k === 'soon' ? 'Clear for now.' : 'Nothing waiting. Dream bigger?'}</p>`;
    return `<section class="col" data-b="${b.k}"><h3>${b.n} <small>${b.s}</small><i>${list.length}</i></h3><div class="cards">${cards}</div></section>`;
  }).join('');
  const rest = S.tasks.filter((t) => resting(t, now())).sort((a, b) => (a.wake! < b.wake! ? -1 : 1));
  $('#restSec').hidden = !rest.length;
  $('#restList').innerHTML = rest
    .map((t) => `<li><button data-id="${esc(t.id)}"><b>${esc(t.title)}</b><span>back ${esc(wakeLabel(t.wake!, now()))}</span></button></li>`)
    .join('');
}

function openFocus(id: string): void {
  if (bubbleLock) clearTimeout(bubbleLock);
  bubbleLock = 0;
  const changed = S.focus !== id;
  setFocus(id);
  renderAll(changed ? { pop: true } : {});
  if (changed) swapIn();
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
}

/* ---------------- body double ---------------- */

let bdIv: ReturnType<typeof setInterval> | 0 = 0;
let bdN = 0;

function checkIn(): void {
  bdN++;
  const t = byId(S.focus);
  const step = t?.steps.find((s) => !s.done)?.t ?? null;
  squeak();
  say(buddyLine(bdN, step), { ttl: 15000 });
}

function bdSchedule(): void {
  if (bdIv) clearInterval(bdIv);
  bdIv = 0;
  if ($<HTMLInputElement>('#bdOn').checked || sitting()) bdIv = setInterval(checkIn, Number($<HTMLSelectElement>('#bdEvery').value) * 6e4);
}

/* ---------------- resume ---------------- */

function resumePip(): void {
  // Nothing to resume on a first visit: the tasks are samples, so Pip says hello instead.
  if (S.sample) return say(hello(), { ttl: 16000 });
  if (weekRecap()) return;
  let seen = false;
  try {
    seen = sessionStorage.getItem('unstuck.resumed') === '1';
  } catch {
    /* ignore */
  }
  if (seen) return;
  const t = resumeCandidate(S.tasks);
  if (!t) return;
  let last = -1;
  t.steps.forEach((s, i) => {
    if (s.done) last = i;
  });
  const n = t.steps.findIndex((s) => !s.done);
  try {
    sessionStorage.setItem('unstuck.resumed', '1');
  } catch {
    /* ignore */
  }
  say(
    {
      txt: `${whenLabel(t.touched)} you got to stone ${last + 1} of “${t.title}”. Want to pick up where you left off?`,
      act: [
        `Pick up at stone ${n + 1}`,
        () => {
          openFocus(t.id);
          say(`Welcome back. Next stone: ${t.steps[n]!.t}`, { ttl: 9000 });
        },
      ],
    },
    { ttl: 16000 },
  );
}

/* ---------------- pick for me ---------------- */

const pop = $('#pickPop');
const pickBtn = $('#pickBtn');
let picking = false;

function openPick(): void {
  pop.hidden = false;
  pickBtn.setAttribute('aria-expanded', 'true');
  pop.querySelector<HTMLButtonElement>('button')?.focus();
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
}

function closePick(): void {
  pop.hidden = true;
  pickBtn.setAttribute('aria-expanded', 'false');
}

async function runPick(en: Energy): Promise<void> {
  if (picking) return;
  closePick();
  unlockAudio();
  const open = S.tasks.filter((t) => isOpen(t, now()));
  const win = pickTask(S.tasks, en);
  if (!win) {
    say('Nothing in your piles yet. Dump something in the notepad first.');
    $('#dumpText').focus();
    return;
  }
  picking = true;
  const before = S.focus;
  const tasksBefore = S.tasks;
  if (!reduce && open.length > 1) {
    $('#piles').scrollIntoView({ behavior: 'smooth', block: 'start' });
    await sleep(450);
    const cards = $$('#board .card');
    let d = 55;
    const i = Math.floor(Math.random() * cards.length);
    const target = cards.findIndex((c) => c.dataset.id === win.id);
    const spins = cards.length * 2 + ((target - i + cards.length) % cards.length);
    for (let k = 0; k < spins; k++) {
      const c = cards[(i + k) % cards.length]!;
      c.classList.add('spot');
      tone(500 + k * 12, 520 + k * 12, 0.05, 0.05, 'square');
      await sleep(d);
      c.classList.remove('spot');
      d = Math.min(260, d * 1.09);
    }
    const wc = document.querySelector(`.card[data-id="${CSS.escape(win.id)}"]`);
    if (wc) {
      wc.classList.add('spot', 'win');
      plip();
      await sleep(700);
      wc.classList.remove('spot', 'win');
    }
  }
  picking = false;
  // While the wheel spun, the person may have opened a task or replaced the
  // piles. Their choice wins; never jump to a task that no longer exists.
  if (S.focus !== before || S.tasks !== tasksBefore || !byId(win.id) || win.done) return;
  openFocus(win.id);
  const n = win.steps.find((s) => !s.done);
  say(
    n
      ? `This one! Only this stone: ${n.t}`
      : win.steps.length
        ? 'This one! Every stone is crossed, so tick it off.'
        : {
            low: 'This one. It’s gentle. Crack it into stones and start with the first.',
            medium: 'This one. Crack it into stones, then take the first.',
            high: 'Ooh, you’ve got energy. This one. Let’s crack it into stones.',
          }[en],
    { ttl: 9000 },
  );
}

/* ---------------- jar of wins ---------------- */

function drawJar(w: ReturnType<typeof winsData>): void {
  const peb: Array<{ r: number; c: string }> = [];
  for (let i = 0; i < w.tasks; i++) peb.push({ r: 17, c: 'var(--tomato)' });
  for (let i = 0; i < w.steps; i++) peb.push({ r: 12, c: 'var(--cobalt)' });
  for (let i = 0; i < w.starts; i++) peb.push({ r: 10, c: 'var(--lemon)' });
  let seed = 42;
  const r = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pos: Array<{ r: number; c: string; x: number; y: number }> = [];
  let x = 34;
  let y = 174;
  let rowH = 0;
  for (const p of peb.slice(0, 70)) {
    if (x + p.r * 2 > 138) {
      x = 34 + r() * 6;
      y -= rowH * 1.7;
      rowH = 0;
    }
    if (y < 64) break;
    pos.push({ ...p, x: x + p.r, y: y - p.r + (r() * 3 - 1.5) });
    x += p.r * 2 + 1 + r() * 2;
    rowH = Math.max(rowH, p.r);
  }
  $('#jar').innerHTML =
    `<rect x="20" y="36" width="130" height="148" rx="32" style="fill:color-mix(in srgb,var(--ink) 5%,transparent);stroke:var(--ink)" stroke-width="4"/>` +
    pos
      .map(
        (p, i) =>
          `<circle class="peb" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.r}" style="fill:${p.c};animation-delay:${(i * 0.06).toFixed(2)}s"/>`,
      )
      .join('') +
    `<rect x="32" y="14" width="106" height="28" rx="11" style="fill:var(--cobalt)"/><path d="M40 72v84" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".55"/>`;
}

let winsDays = 1;

function openWins(days = 1): void {
  winsDays = days;
  const week = days > 1;
  const w = winsData(S.tasks, now(), days);
  $('#winsH').textContent = week ? 'This week’s jar' : 'Today’s jar';
  $$('#winsSeg button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.d) === days)));
  $('#winsPro').hidden = !week || isPro() || !shop.available;
  $('#winsSub').textContent =
    w.items.length || w.starts
      ? week
        ? 'All of this moved in seven days. Every stone is still crossed.'
        : 'Small things moved today. That’s how big things move.'
      : 'An empty jar is just a jar waiting. Opening this page counts as showing up.';
  const pl = (n: number, a: string, b: string): string => `<b>${n}</b> ${n === 1 ? a : b}`;
  const parts: string[] = [];
  if (w.tasks) parts.push(pl(w.tasks, 'task finished', 'tasks finished'));
  if (w.steps) parts.push(pl(w.steps, 'stone crossed', 'stones crossed'));
  if (w.starts) parts.push(pl(w.starts, 'start of the sun', 'starts of the sun'));
  $('#winsSum').innerHTML = parts.length
    ? `${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`
    : 'Nothing in the jar yet. It fills as you go.';
  $('#winsList').innerHTML = w.items
    .map(
      (i) =>
        `<li class="${i.kind === 'task' ? '' : 'st'}"><i></i><span>${esc(i.txt)}</span>${i.kind === 'task' ? `<button data-back="${esc(i.id)}">Put back</button>` : ''}</li>`,
    )
    .join('');
  $('#copyBox').hidden = true;
  $('#winsShare').hidden = !w.steps;
  drawPond();
  drawJar(w);
  openSheet($('#winsOv'), $('#winsClose'));
  if (w.items.length) setTimeout(() => tone(880, 1320, 0.1, 0.05), 300);
}

/* ---------------- Pip's pond and looks ---------------- */

/** Pip without anything on, for previews. */
let pipBase = '';

function wear(id: string): void {
  const l = lookById(id);
  $('#lookS').innerHTML = l.svg;
  $('#lookP').innerHTML = l.svg;
}

/** The look in use. A Pro look comes off if Pro ends, and goes back on if it returns. */
function currentLook(): string {
  const l = lookById(store.get<string>('look', 'none'));
  return mayWear(l, M.life, isPro()) ? l.id : 'none';
}

function drawPond(): void {
  const next = nextThing(M.life);
  $('#pond').innerHTML = pondSvg(M.life);
  // Before the first stone, a zero would argue with the sample tasks' own count above it.
  $('#pondSub').textContent = !M.life
    ? `Cross your first stone and ${next?.name ?? 'something'} turns up.`
    : `${M.life} ${M.life === 1 ? 'stone' : 'stones'} crossed, ever. ` + (next ? `At ${next.at}, ${next.name} turns up.` : 'The pond has everything now.');
  const on = currentLook();
  $('#looks').innerHTML = LOOKS.map((l) => {
    const ok = mayWear(l, M.life, isPro());
    const note = ok ? '' : l.pro ? 'Pro' : `at ${l.at} stones`;
    return `<button data-look="${l.id}" aria-pressed="${l.id === on}"${!ok && !l.pro ? ' disabled' : ''}><svg viewBox="-34 -74 68 78" aria-hidden="true"${ok ? '' : ' opacity=".55"'}>${pipBase}${l.svg}</svg>${esc(l.name)}${note ? `<small>${note}</small>` : ''}</button>`;
  }).join('');
}

/* ---------------- share a win ---------------- */

let card: { c: WinCard; title: string } | null = null;

function openShare(c: Omit<WinCard, 'look'>, title = ''): void {
  card = { c: { ...c, look: lookById(currentLook()).svg }, title };
  $<HTMLInputElement>('#shareName').checked = false;
  $('#shareNameRow').hidden = !title;
  $('#shareMsg').textContent = '';
  openSheet($('#shareOv'), $('#shareGo'));
  void redrawCard();
}

async function redrawCard(): Promise<void> {
  if (!card) return;
  const named = $<HTMLInputElement>('#shareName').checked && card.title;
  const { title: _drop, ...plain } = card.c;
  card.c = named ? { ...plain, title: card.title } : plain;
  try {
    await drawCard($<HTMLCanvasElement>('#shareCv'), card.c);
  } catch {
    $('#shareMsg').textContent = 'The picture didn’t draw this time. Copy as text still works from the jar.';
  }
}

async function sendCard(): Promise<void> {
  if (!card) return;
  const link = serverPage('get') ?? '';
  const png = $<HTMLCanvasElement>('#shareCv').toDataURL('image/png');
  const how = await shareImage(png, cardText(card.c, link));
  if (how === 'failed') $('#shareMsg').textContent = 'That didn’t open. Try once more?';
  else if (how !== 'canceled') {
    tally('share');
    M.shy = 0;
    saveMoments();
    closeSheets();
    if (how === 'saved') toast('Saved the picture to your downloads.');
  }
}

/* ---------------- sit with Pip ---------------- */

let wake: { release: () => Promise<void> } | null = null;
let riverOn = false;

const sitting = (): boolean => !$('#sitOv').hidden;

function drawSit(): void {
  if (!sitting()) return;
  const t = byId(S.focus);
  const step = nextStepOf(t);
  $('#sitTask').textContent = t ? t.title : 'Nothing picked, and that’s fine';
  $('#sitStep').textContent = step || (t ? 'Just be here with it' : 'Just five minutes');
  $('#sitTime').textContent = fmt(T.left);
  $('#sitMain').textContent = $('#tMain').textContent;
  $('#sitDone').hidden = !step;
}

async function keepAwake(on: boolean): Promise<void> {
  try {
    if (!on) {
      await wake?.release();
      wake = null;
    } else if (!wake && 'wakeLock' in navigator) wake = await navigator.wakeLock.request('screen');
  } catch {
    wake = null;
  }
}

function openSit(): void {
  tally('sit');
  $('#sitSay').textContent = 'I’ll sit right here while you work.';
  openSheet($('#sitOv'), $('#sitMain'));
  drawSit();
  bdSchedule();
  void keepAwake(true);
}

function endSit(): void {
  riverOn = riverSound(false);
  $('#sitSound').setAttribute('aria-pressed', 'false');
  bdSchedule();
  void keepAwake(false);
}

/* ---------------- sheets (dialogs) ---------------- */

/** Open sheets, top last. A sheet can open over another (Settings → paywall → confirm). */
const sheetStack: Array<{ ov: HTMLElement; back: HTMLElement | null }> = [];

function openSheet(ov: HTMLElement, first: HTMLElement): void {
  if (!ov.hidden) {
    first.focus();
    return;
  }
  sheetStack.push({ ov, back: document.activeElement as HTMLElement | null });
  ov.style.zIndex = String(70 + sheetStack.length);
  ov.hidden = false;
  // Focus the first control without scrolling the sheet down to it, so the
  // sheet always opens at its title.
  first.focus({ preventScroll: true });
  ov.scrollTop = 0;
  ov.querySelectorAll<HTMLElement>('.sheet').forEach((sh) => (sh.scrollTop = 0));
}

/** Close the top sheet and return focus to whatever opened it. False if none was open. */
function closeSheets(): boolean {
  const top = sheetStack.pop();
  if (top) {
    top.ov.hidden = true;
    if (top.ov.id === 'sitOv') endSit();
    top.back?.focus?.();
    return true;
  }
  const stray = $$('.ovl').filter((o) => !o.hidden);
  stray.forEach((o) => (o.hidden = true));
  return stray.length > 0;
}

/** Keep keyboard focus inside the top sheet. */
function trapFocus(e: KeyboardEvent): void {
  if (e.key !== 'Tab') return;
  const ov = sheetStack[sheetStack.length - 1]?.ov ?? $$('.ovl').find((o) => !o.hidden);
  if (!ov) return;
  const items = $$<HTMLElement>('a[href],button:not([disabled]),textarea:not([hidden]),input,select', ov).filter((x) => x.offsetParent !== null);
  if (!items.length) return;
  const first = items[0]!;
  const last = items[items.length - 1]!;
  if (!ov.contains(document.activeElement)) {
    e.preventDefault();
    first.focus();
  } else if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/* ---------------- toast, banner, confetti ---------------- */

let toastT: ReturnType<typeof setTimeout> | 0 = 0;
let toastFn: (() => void) | null = null;

/** A short message, optionally with one action button (Undo, Go Pro…). */
function toast(txt: string, undo?: () => void, label = 'Undo'): void {
  $('#toastTxt').textContent = txt;
  toastFn = undo ?? null;
  const b = $('#toastUndo');
  b.hidden = !undo;
  b.textContent = label;
  $('#toast').hidden = false;
  if (toastT) clearTimeout(toastT);
  toastT = setTimeout(
    () => {
      $('#toast').hidden = true;
      toastFn = null;
    },
    undo ? 6000 : 4500,
  );
}

function banner(txt: string | null): void {
  $('#banner').hidden = !txt;
  $('#bannerTxt').textContent = txt ?? '';
}

const CONF = ['#ff5533', '#2f45ff', '#ffd84d', '#2fc46a', '#14110f'];

function burst(el: Element, n: number): void {
  if (reduce) return;
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  for (let i = 0; i < n; i++) {
    const p = document.createElement('span');
    p.className = 'p';
    p.style.cssText = `left:${cx - 4}px;top:${cy - 4}px;background:${CONF[i % 5]}`;
    document.body.appendChild(p);
    const a = (Math.PI * 2 * i) / n + Math.random() * 0.5;
    const d = 36 + Math.random() * 44;
    p.animate(
      [
        { transform: 'none', opacity: 1 },
        { transform: `translate(${(Math.cos(a) * d).toFixed(0)}px,${(Math.sin(a) * d).toFixed(0)}px) rotate(260deg)`, opacity: 0 },
      ],
      { duration: 700, easing: 'cubic-bezier(.2,.8,.3,1)' },
    ).onfinish = () => p.remove();
  }
}

function bigBurst(): void {
  if (reduce) return;
  const r = $('#focus').getBoundingClientRect();
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('span');
    p.className = 'p';
    const x = r.left + Math.random() * r.width;
    p.style.cssText = `left:${x}px;top:${Math.max(0, r.top) - 10}px;background:${CONF[i % 5]};width:${6 + Math.random() * 6}px;height:${8 + Math.random() * 8}px`;
    document.body.appendChild(p);
    p.animate(
      [
        { transform: 'translate(0,0) rotate(0)' },
        {
          transform: `translate(${(Math.random() * 120 - 60).toFixed(0)}px,${(Math.min(r.height, innerHeight) * (0.6 + Math.random() * 0.4)).toFixed(0)}px) rotate(${(Math.random() * 720).toFixed(0)}deg)`,
          opacity: 0,
        },
      ],
      { duration: 1600 + Math.random() * 1200, delay: Math.random() * 300, easing: 'cubic-bezier(.25,.6,.4,1)' },
    ).onfinish = () => p.remove();
  }
}

/* ---------------- render ---------------- */

function renderAll(o: RenderOpts = {}): void {
  drawSit();
  renderBoard();
  renderPlan();
  renderTrack(o);
  drawTimerBtns();
}

/* ---------------- wiring ---------------- */

function wire(): void {
  $('#soundBtn').addEventListener('click', () => {
    setSoundEnabled(!soundEnabled());
    store.set('sound', soundEnabled());
    unlockAudio();
    drawSound();
    if (soundEnabled()) plip();
  });
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  // The same two switches live in Settings, where phones find them.
  $('#stSound').addEventListener('change', () => $('#soundBtn').click());
  $('#stDark').addEventListener('change', () => $('#themeBtn').click());
  systemDark.addEventListener('change', () => {
    if (store.get<boolean | null>('dark', null) !== null) return;
    dark = systemDark.matches;
    applyTheme();
  });

  $('#themeBtn').addEventListener('click', (e) => {
    const go = (): void => {
      dark = !dark;
      store.set('dark', dark);
      applyTheme();
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
    if (reduce || !doc.startViewTransition) {
      go();
      return;
    }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    try {
      const vt = doc.startViewTransition(go);
      vt.ready
        .then(() =>
          document.documentElement.animate(
            { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${R}px at ${x}px ${y}px)`] },
            { duration: 560, easing: 'cubic-bezier(.7,0,.2,1)', pseudoElement: '::view-transition-new(root)' },
          ),
        )
        .catch(() => {});
    } catch {
      go();
    }
  });

  $('#bAct').addEventListener('click', (e) => {
    e.stopPropagation();
    bubbleAct?.();
  });

  $('#stonesG').addEventListener('click', (e) => {
    const t = byId(S.focus);
    if (!t) return;
    const target = e.target as Element;
    if (target.closest('#boulder')) {
      void breakDown(t);
      return;
    }
    const g = target.closest<SVGGElement>('.stone');
    if (g) void toggleStep(t, Number(g.dataset.i));
  });

  $('#pip').addEventListener('click', () => {
    squeak();
    const b = $('#pip .bob');
    if (!reduce)
      b.animate(
        [
          { transform: 'translateY(0) scale(1,1)' },
          { transform: 'translateY(-20px) scale(.9,1.12)' },
          { transform: 'translateY(0) scale(1.16,.84)' },
          { transform: 'translateY(0) scale(1,1)' },
        ],
        { duration: 520, easing: 'ease-out' },
      );
    say(POKE[Math.floor(Math.random() * POKE.length)]!, { ttl: 3500 });
  });

  $('.dial').addEventListener('click', () => $('#tMain').click());

  const tabs = $('#tabs');
  tabs.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-go]');
    if (!b) return;
    document.getElementById(b.dataset.go!)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    buzz('tap');
  });
  const io = new IntersectionObserver(
    (es) => {
      for (const en of es) if (en.isIntersecting) $$('button', tabs).forEach((b) => b.classList.toggle('on', b.dataset.go === en.target.id));
    },
    { rootMargin: '-45% 0px -50% 0px' },
  );
  ['focus', 'plan', 'dumpP', 'piles'].forEach((id) => io.observe(document.getElementById(id)!));

  /* plan panel */
  $('#fTitle').addEventListener('change', (e) => {
    const t = byId(S.focus);
    const input = e.target as HTMLInputElement;
    const v = cut(clean(input.value), LIMITS.TITLE_MAX);
    if (t && v) {
      t.title = v;
      save(t);
    } else if (t) input.value = t.title;
  });
  $('#fTitle').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
  });
  $('#fBucket').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    const t = byId(S.focus);
    if (b && t && (b.dataset.b === 'now' || b.dataset.b === 'soon' || b.dataset.b === 'someday')) {
      t.bucket = b.dataset.b;
      save(t);
    }
  });
  $('#fDue').addEventListener('change', (e) => {
    const t = byId(S.focus);
    if (!t) return;
    const v = (e.target as HTMLInputElement).value;
    if (v && isDay(v)) t.due = v;
    else delete t.due;
    save(t);
    if (t.due) say(daysUntil(t.due, now()) <= 1 ? 'Noted. I’ll keep this one near the top.' : 'Noted. I’ll nudge you the day before.', { ttl: 4000 });
  });
  $('#fRepeat').innerHTML = REPEATS.map((r) => `<option value="${r.v}">${r.n}</option>`).join('');
  $('#fRepeat').addEventListener('change', (e) => {
    const t = byId(S.focus);
    if (!t) return;
    const r = toRepeat((e.target as HTMLSelectElement).value);
    if (r) {
      t.repeat = r;
      say('A routine. Finish it, and it comes back on its next day.', { ttl: 5000 });
    } else {
      delete t.repeat;
      delete t.wake;
    }
    save(t);
  });
  $('#fCue').addEventListener('change', (e) => {
    const t = byId(S.focus);
    if (!t) return;
    const v = (e.target as HTMLInputElement).value.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (v === (t.cue ?? '')) return;
    if (v) {
      t.cue = v;
      const step = nextStepOf(t);
      say(step ? `Okay. ${v}: ${step}` : `Okay. ${v}, we start.`, { ttl: 6000 });
    } else delete t.cue;
    save(t);
  });
  $('#fCue').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
  });
  $('#restList').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-id]');
    if (b) openFocus(b.dataset.id!);
  });
  $('#fEnergy').addEventListener('change', (e) => {
    const t = byId(S.focus);
    const v = (e.target as HTMLSelectElement).value;
    if (t && (v === 'low' || v === 'medium' || v === 'high')) {
      t.energy = v;
      save(t);
    }
  });
  $('#fSpice').addEventListener('input', drawSpice);
  $('#fSpice').addEventListener('change', (e) => {
    const t = byId(S.focus);
    const input = e.target as HTMLInputElement;
    const v = Number(input.value);
    if (!t || v < 1 || v > 5) return;
    if (!isPro() && v !== t.spice) {
      input.value = String(t.spice);
      drawSpice();
      void openPaywall('Choosing the step size is part of Pro.');
      return;
    }
    t.spice = v as Spice;
    save(t);
  });
  $('#fMode').addEventListener('change', (e) => {
    const t = byId(S.focus);
    const sel = e.target as HTMLSelectElement;
    if (!t) return;
    if (!isPro() && sel.value !== t.mode) {
      sel.value = t.mode;
      void openPaywall('“It’s for” modes are part of Pro.');
      return;
    }
    t.mode = sel.value as Mode;
    save(t);
  });
  $('#fBreak').addEventListener('click', () => {
    const t = byId(S.focus);
    if (t) void breakDown(t);
  });
  $('#fDone').addEventListener('click', () => {
    const t = byId(S.focus);
    if (t) finishTask(t);
  });
  $('#fDel').addEventListener('click', () => {
    const t = byId(S.focus);
    if (!t) return;
    const i = S.tasks.indexOf(t);
    S.tasks.splice(i, 1);
    setFocus(null);
    persist();
    renderAll();
    toast(`Deleted “${t.title}”`, () => {
      S.tasks.splice(Math.min(i, S.tasks.length), 0, t);
      setFocus(t.id);
      save(t);
    });
  });
  $('#fSteps').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-a]');
    if (!b) return;
    const t = byId(S.focus);
    const i = Number(b.closest<HTMLElement>('li')?.dataset.i);
    const s = t?.steps[i];
    if (!t || !s) return;
    if (b.dataset.a === 'chk') void toggleStep(t, i);
    else if (b.dataset.a === 'split') {
      if (breaking) return;
      if (!isPro()) {
        void openPaywall('“Smaller” is part of Pro.');
        return;
      }
      b.textContent = '…';
      b.disabled = true;
      void breakDown(t, i);
    } else {
      const [gone] = t.steps.splice(i, 1);
      save(t);
      toast('Stone removed', () => {
        t.steps.splice(Math.min(i, t.steps.length), 0, gone!);
        save(t);
      });
    }
  });
  $('#fAdd').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = byId(S.focus);
    const input = $<HTMLInputElement>('#fAddIn');
    const v = cut(clean(input.value), LIMITS.STEP_MAX);
    if (!t || !v) return;
    if (t.steps.length >= 40) {
      toast('That’s a lot of stones. Finish a few first.');
      return;
    }
    t.steps.push({ t: v, done: false, at: 0 });
    input.value = '';
    save(t, { pop: false });
    plip();
  });

  /* piles */
  $('#board').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-act]');
    if (!b) return;
    const t = byId(b.closest<HTMLElement>('.card')?.dataset.id ?? null);
    if (!t) return;
    if (b.dataset.act === 'open') openFocus(t.id);
    else {
      burst(b, 14);
      plip();
      b.closest('.card')?.classList.add('gone');
      setTimeout(() => finishTask(t), reduce ? 0 : 280);
    }
  });

  /* timer */
  $('#tMain').addEventListener('click', () => {
    unlockAudio();
    if (!T.run && !byId(S.focus)) {
      say('Pick a task first, then I’ll raise the sun.', { ttl: 4000 });
      return;
    }
    if (T.run) {
      if (T.iv) clearInterval(T.iv);
      T.iv = 0;
      T.run = false;
      T.left = Math.max(0, Math.ceil((T.end - now()) / 1000));
      say('Paused. The sun will wait for you.', { ttl: 5000 });
      drawTimerBtns();
      updateSun();
      timerSide();
      return;
    }
    if (T.done) {
      T.total = 300;
      T.left = 300;
      T.done = false;
    }
    const t = byId(S.focus);
    if (T.left === T.total && t) {
      t.starts = [...(t.starts ?? []), now()].slice(-40);
      save(t);
    }
    T.end = now() + T.left * 1000;
    T.run = true;
    tally('timer');
    const n = t?.steps.find((s) => !s.done);
    say(n ? `Go. Only this stone: ${n.t}` : 'Go. Only the next tiny thing. Nothing else exists.', { ttl: 8000 });
    if (T.iv) clearInterval(T.iv);
    T.iv = setInterval(tick, 1000);
    drawTimerBtns();
    updateSun();
    tone(440, 660, 0.25, 0.1);
    timerSide();
    void maybeAskAlerts();
  });
  $('#tPlus').addEventListener('click', () => {
    T.total += 300;
    T.left += 300;
    T.end += 3e5;
    say('Five more minutes of sun. You’re rolling.', { ttl: 4000 });
    updateSun();
    timerSide();
  });
  $('#tReset').addEventListener('click', () => {
    if (T.iv) clearInterval(T.iv);
    Object.assign(T, { total: 300, left: 300, run: false, done: false, iv: 0 });
    drawTimerBtns();
    updateSun();
    timerSide();
  });

  /* body double */
  $('#bdOn').addEventListener('change', (e) => {
    unlockAudio();
    bdN = 0;
    const t = byId(S.focus);
    const on = (e.target as HTMLInputElement).checked;
    const every = $<HTMLSelectElement>('#bdEvery').value;
    say(
      on
        ? t
          ? `I’ll sit right here while you work on “${t.title}”. I’ll check in every ${every} minutes.`
          : 'I’m here. Pick a task and I’ll keep you company.'
        : 'Okay, I’ll be quiet. Flip me back on anytime.',
      { ttl: 7000 },
    );
    bdSchedule();
  });
  $('#bdEvery').addEventListener('change', bdSchedule);

  /* pick for me */
  pickBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (pop.hidden) openPick();
    else closePick();
  });
  $('#emptyPick').addEventListener('click', (e) => {
    e.stopPropagation();
    openPick();
  });
  document.addEventListener('click', (e) => {
    if (!pop.hidden && !pop.contains(e.target as Node) && e.target !== pickBtn) closePick();
  });
  pop.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-en]');
    const en = b?.dataset.en;
    if (en === 'low' || en === 'medium' || en === 'high') void runPick(en);
  });

  /* wins jar */
  $('#winsBtn').addEventListener('click', () => openWins());
  $('#winsSeg').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-d]');
    if (b) openWins(Number(b.dataset.d));
  });
  $('#winsShare').addEventListener('click', () => openShare({ stones: winsData(S.tasks, now(), winsDays).steps, week: winsDays > 1 }));
  $('#looks').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-look]');
    if (!b) return;
    const l = lookById(b.dataset.look!);
    if (!mayWear(l, M.life, isPro())) {
      if (l.pro) void openPaywall(`The ${l.name.toLowerCase()} is part of Pip’s Pro wardrobe.`);
      return;
    }
    store.set('look', l.id);
    wear(l.id);
    drawPond();
    document.querySelector<HTMLElement>(`#looks [data-look="${l.id}"]`)?.focus();
  });
  $('#shareName').addEventListener('change', () => void redrawCard());
  $('#shareGo').addEventListener('click', () => void sendCard());
  $('#shareClose').addEventListener('click', () => closeSheets());
  $('#shareOv').addEventListener('click', (e) => {
    if ((e.target as Element).id === 'shareOv') closeSheets();
  });
  $('#sitBtn').addEventListener('click', () => {
    unlockAudio();
    openSit();
  });
  $('#sitClose').addEventListener('click', () => closeSheets());
  $('#sitMain').addEventListener('click', () => {
    $<HTMLButtonElement>('#tMain').click();
    drawSit();
  });
  $('#sitDone').addEventListener('click', () => {
    const t = byId(S.focus);
    const i = t ? t.steps.findIndex((x) => !x.done) : -1;
    if (t && i >= 0) void toggleStep(t, i).then(drawSit);
  });
  $('#sitSound').addEventListener('click', () => {
    riverOn = riverSound(!riverOn);
    $('#sitSound').setAttribute('aria-pressed', String(riverOn));
  });
  document.addEventListener('visibilitychange', () => {
    // The phone lets go of the screen lock when the app is hidden; take it back on return.
    if (document.visibilityState === 'visible' && sitting()) {
      wake = null;
      void keepAwake(true);
    }
  });
  $('#winsProBtn').addEventListener('click', () => void openPaywall('More help from Pip, every day of the week.'));
  $('#winsClose').addEventListener('click', () => closeSheets());
  $('#winsOv').addEventListener('click', (e) => {
    if ((e.target as Element).id === 'winsOv') {
      closeSheets();
      return;
    }
    const b = (e.target as Element).closest<HTMLElement>('[data-back]');
    if (b) {
      const t = byId(b.dataset.back ?? null);
      if (t) {
        t.done = false;
        delete t.doneAt;
        unspawn(S.tasks, t, now());
        if (!t.steps.length) countStone(M, now(), -1);
        saveMoments();
        save(t);
        openWins(winsDays);
      }
    }
  });
  $('#winsCopy').addEventListener('click', async () => {
    const txt = winsText(winsData(S.tasks, now(), winsDays), winsDays);
    try {
      await navigator.clipboard.writeText(txt);
      toast('Copied. Go share a tiny win.');
    } catch {
      const box = $<HTMLTextAreaElement>('#copyBox');
      box.value = txt;
      box.hidden = false;
      box.select();
    }
  });

  /* care sheet */
  $('#careClose').addEventListener('click', () => closeSheets());
  $('#careOv').addEventListener('click', (e) => {
    if ((e.target as Element).id === 'careOv') closeSheets();
  });

  document.addEventListener('keydown', (e) => {
    trapFocus(e);
    if (e.key === 'Escape') {
      if (closeSheets()) return;
      if (!pop.hidden) {
        closePick();
        pickBtn.focus();
      }
    }
  });
  onBackButton(() => {
    if (closeSheets()) return true;
    if (!pop.hidden) {
      closePick();
      return true;
    }
    return false;
  });

  /* toast and banner */
  $('#toastUndo').addEventListener('click', () => {
    const fn = toastFn;
    toastFn = null;
    $('#toast').hidden = true;
    fn?.();
  });
  $('#bannerX').addEventListener('click', () => banner(null));

  /* misc */
  $('#clearSample').addEventListener('click', () => {
    dropSample();
    renderAll();
    $('#dumpText').focus();
    say('Fresh river. Dump whatever’s rattling around and I’ll help sort it.');
  });
  $('#toDump').addEventListener('click', goDump);
  $('#dump').addEventListener('submit', (e) => void sortDump(e));
  $('#dumpText').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void sortDump(e);
  });

  new ResizeObserver(() => {
    if (trackEl.clientWidth !== G.W) renderTrack();
  }).observe(trackEl);

  onAppState((active) => {
    if (!active) {
      store.flush();
      if (syncer.on) void syncer.run();
      return;
    }
    if (T.run) tick();
    void loadRemoteConfig();
    if (syncer.on) void syncer.run();
    void syncTrialReminder();
  });
}

/* ---------------- Lock Screen timer, alerts and widgets ---------------- */

interface SavedTimer {
  total: number;
  left: number;
  end: number;
  run: boolean;
  done: boolean;
  task: string | null;
}

const alertsOn = (): boolean => store.get<boolean>('alerts', true) !== false;
const nextStepOf = (t: Task | null): string => t?.steps.find((x) => !x.done)?.t ?? '';

function saveTimer(): void {
  const v: SavedTimer = { total: T.total, left: T.left, end: T.end, run: T.run, done: T.done, task: S.focus };
  store.set('timer', v, true);
}

/** Bring back a timer from before the app was closed. One that ended meanwhile shows as done, quietly. */
function restoreTimer(): void {
  const v = store.get<Partial<SavedTimer> | null>('timer', null);
  if (!v || typeof v.total !== 'number' || !(v.total > 0) || v.total > 6 * 3600 || typeof v.left !== 'number') return;
  if (typeof v.task === 'string' && byId(v.task)) S.focus = v.task;
  T.total = Math.round(v.total);
  if (v.run && typeof v.end === 'number') {
    T.end = v.end;
    T.left = Math.max(0, Math.min(T.total, Math.ceil((v.end - now()) / 1000)));
    if (T.left > 0) {
      T.run = true;
      T.iv = setInterval(tick, 1000);
    } else T.done = true;
  } else {
    T.left = Math.max(0, Math.min(T.total, Math.round(v.left)));
    T.done = v.done === true;
  }
}

/** Keep the alert, the Lock Screen timer and the widgets in step with the in-app timer. */
function timerSide(): void {
  saveTimer();
  const t = byId(S.focus);
  const step = nextStepOf(t);
  const live = { endsAt: T.end, leftSec: T.left, totalSec: T.total, task: t?.title ?? 'Five minutes', step };
  if (T.run && alertsOn()) {
    void notify.timerAt(
      T.end,
      step ? `Tick off “${step}” if it’s done. Keep going or stop: both count.` : 'Keep going or stop here. Both count.',
      t && step && !S.sample ? { task: t.id, step } : null,
    );
    void showLiveTimer({ ...live, state: 'running' });
  } else {
    void notify.cancelTimer();
    if (T.done && alertsOn()) void showLiveTimer({ ...live, state: 'done', leftSec: 0 });
    else if (!T.run && !T.done && T.left < T.total && alertsOn()) void showLiveTimer({ ...live, state: 'paused' });
    else void hideLiveTimer();
  }
  publishWidgetsNow();
}

/** The first time the timer starts, ask (once) whether Pip may alert when it ends. */
async function maybeAskAlerts(): Promise<void> {
  if (!notify.available || !alertsOn()) return;
  // 'quiet' (iPhone provisional) would deliver the alert silently, so ask for the real thing.
  const st = await notificationStatus();
  if (st !== 'prompt' && st !== 'quiet') return;
  if (await notify.ask()) timerSide();
}

/* ---------------- Pip's daily nudge ---------------- */

let N: NudgeState = reviveState(null);
let nudgeT: ReturnType<typeof setTimeout> | 0 = 0;
const saveNudge = (): void => store.set('nudge', N);

/* ---------------- anonymous daily totals, only after a yes ---------------- */

let C: Counts = freshCounts(Date.now());
/** The server's switch. While it's off, nothing is asked, counted or sent. */
let countsOpen = false;
let countsBusy = false;

function tally(m: CountMetric): void {
  if (countsOpen && !S.sample && bump(C, m, now())) store.set('counts', C);
}

async function sendCounts(): Promise<void> {
  if (!countsOpen || countsBusy || !api.enabled) return;
  const r = report(C, now());
  if (!r) return;
  countsBusy = true;
  try {
    if (await api.counts(r)) settleReport(C, r, now());
    store.set('counts', C);
  } catch {
    /* The tally waits for next time. */
  } finally {
    countsBusy = false;
  }
}

function setCounts(yes: boolean): void {
  answer(C, yes);
  store.set('counts', C);
}

/** Asked once, as one of Pip's lines. No answer means no. */
function askCounts(): void {
  if (!countsOpen || T.run || sheetStack.length || !mayAskCounts(C, M.life, now())) return;
  setCounts(false);
  say(
    {
      txt: 'Can I add your stones to everyone’s total? Just numbers, never what they say.',
      act: [
        'Count me in',
        () => {
          setCounts(true);
          say('Counted. You can change it in Settings.', { ttl: 5000 });
        },
      ],
    },
    { ttl: 15000 },
  );
}

/* ---------------- extras: the look back, Pro offers, the rating box ---------------- */

let M: Moments = reviveMoments(null);
const saveMoments = (): void => {
  if (!S.sample) store.set('moments', M);
};
/** Something went wrong in this session, so it isn't the time to ask for anything. */
let rough = false;

/** A quiet mention of Pro after a good moment. Once a week at most, and never while the timer runs. */
function offerPro(): void {
  if (isPro() || !shop.available || S.sample || rough || T.run || sheetStack.length || !mayOffer(M, now())) return;
  M.offerAt = now();
  saveMoments();
  say({ txt: 'Three stones today. If bigger days come, Pro has 60 AI helps a day.', act: ['See Pro', () => void openPaywall()] }, { ttl: 10000 });
}

/** After a finished task, let the store show its own rating box. The store decides if it appears. */
async function maybeAskReview(): Promise<void> {
  if (rough || S.sample || T.run || sheetStack.length || !mayAskReview(M, now())) return;
  if (!(await requestReview())) return;
  M.reviewAt = now();
  saveMoments();
}

/** Sunday evening or Monday: one line about the week, if anything was crossed. */
function weekRecap(): boolean {
  if (S.sample) return false;
  const wk = recapWeek(M, now());
  if (!wk) return false;
  const until = wk.from + 7 * DAY;
  const n = S.tasks.reduce((a, t) => a + t.steps.filter((x) => x.done && x.at >= wk.from && x.at < until).length, 0);
  if (!n) return false;
  M.recap = wk.key;
  saveMoments();
  say({ txt: `${n} ${n === 1 ? 'stone' : 'stones'} crossed this week. Every one counts.`, act: ['Open the jar', () => openWins(7)] }, { ttl: 14000 });
  return true;
}

/** "Tonight" on a due nudge. Dropped if a stone gets crossed first, or the task goes away. */
let snoozed: string | null = null;

function snoozeTonight(a: NotifyAction): void {
  const at = tonight(now());
  if (at === null || !a.title || !a.body) return;
  snoozed = a.task ?? '';
  void notify.snooze({ at, title: a.title, body: a.body.replace(/\btoday\b/, 'tonight'), task: a.task });
  say('Okay. I’ll bring it back at 7 tonight.', { ttl: 5000 });
}

function stoneCrossed(): void {
  void notify.cancelSnooze();
  snoozed = null;
  noteActivity(N, now(), 'stone');
  saveNudge();
  tally('stone');
  if (shouldAsk(N) && notify.available && !S.sample) setTimeout(() => void askToNudge(), 2600);
  else if (!S.sample) setTimeout(askCounts, 6500);
}

/** What Pip can point at right now. */
function nudgeContext(): { ctx: NudgeContext; task?: string } {
  const open = S.tasks.filter((t) => isOpen(t, now()));
  const f = byId(S.focus);
  const started = (t: Task): boolean => t.steps.some((x) => x.done) && t.steps.some((x) => !x.done);
  const h = f && !f.done && started(f) ? f : open.find(started);
  const y = new Date(now());
  y.setHours(0, 0, 0, 0);
  const to = y.getTime();
  const from = to - DAY;
  const monday = weekStart(now());
  let yesterday = 0;
  let week = 0;
  for (const t of S.tasks)
    for (const x of t.steps) {
      if (x.done && x.at >= from && x.at < to) yesterday++;
      if (x.done && x.at >= monday) week++;
    }
  const fStep = f && !f.done ? nextStepOf(f) : '';
  // A task due today or tomorrow comes first; the soonest wins.
  const d = open
    .filter((t) => t.due && daysUntil(t.due, now()) >= 0 && daysUntil(t.due, now()) <= 1)
    .sort((a, b) => daysUntil(a.due!, now()) - daysUntil(b.due!, now()))[0];
  return {
    ctx: {
      focus: f && !f.done ? { title: f.title, step: fStep || null, ...(f.cue ? { cue: f.cue } : {}) } : null,
      half: h ? { title: h.title, step: nextStepOf(h), left: h.steps.filter((x) => !x.done).length } : null,
      open: open.length,
      yesterday,
      week,
      due: d ? { title: d.title, step: nextStepOf(d) || null, when: daysUntil(d.due!, now()) === 0 ? 'today' : 'tomorrow' } : null,
    },
    task: d?.id ?? h?.id ?? (fStep ? f!.id : undefined),
  };
}

/** Re-plan Pip's nudges soon (batched, so a burst of changes plans once). */
function scheduleNudges(): void {
  if (!notify.available) return;
  if (nudgeT) clearTimeout(nudgeT);
  nudgeT = setTimeout(() => void planNudgesNow(), 1500);
}

async function planNudgesNow(): Promise<void> {
  nudgeT = 0;
  if (S.sample) return void notify.cancelNudges();
  settle(N, now());
  if (snoozed) {
    const t = byId(snoozed);
    if (!t || t.done) {
      snoozed = null;
      void notify.cancelSnooze();
    }
  }
  const { ctx, task } = nudgeContext();
  const plans = planNudges(N, ctx, now(), Math.random, task);
  commit(N, (await notify.nudges(plans, isPro())) ? plans : [], now());
  saveNudge();
}

/** After the first crossed stone, Pip offers to nudge. Asked once, never as a pop-up on launch. */
async function askToNudge(): Promise<void> {
  if (!shouldAsk(N)) return;
  const st = await notificationStatus();
  N.asked = now();
  saveNudge();
  if (st === 'full' || st === 'denied') return;
  say(
    {
      txt: 'Want a nudge tomorrow with your next stone? One a day, never more.',
      act: [
        'Yes, nudge me',
        () =>
          void notify.ask().then((ok) => {
            say(ok ? 'Deal. One gentle nudge a day. Change it in Settings.' : 'No nudges, then. Your list still works.', { ttl: 5000 });
            scheduleNudges();
          }),
      ],
    },
    { ttl: 15000 },
  );
}

/** A tap on a notification, or one of its buttons. */
function onNotify(a: NotifyAction): void {
  if (a.open === 'nudge' && a.action !== 'later') tally('nudge_tap');
  if (a.open === 'nudge') {
    if (a.nid) {
      noteOpened(N, a.nid);
      saveNudge();
    }
    if (a.action === 'later') return;
    if (a.action === 'tonight') {
      snoozeTonight(a);
      return;
    }
    if (a.action === 'jar' || (a.action === 'tap' && a.kind === 'recap')) {
      openLink('home');
      openWins(7);
      return;
    }
    const t = a.task ? byId(a.task) : null;
    if (a.action === 'pick' || (a.action === 'tap' && a.kind === 'pick')) {
      openLink('home');
      openPick();
    } else if (a.action === 'add' || (a.action === 'tap' && a.kind === 'dump')) openLink('add');
    else if (t && !t.done) {
      openLink('task', t.id);
      const i = t.steps.findIndex((x) => !x.done);
      if (a.action === 'start') setTimeout(() => !T.run && $<HTMLButtonElement>('#tMain').click(), 500);
      else if (a.action === 'smaller' && i >= 0) {
        if (isPro()) void breakDown(t, i);
        else void openPaywall('“Smaller” is part of Pro.');
      }
    } else openLink('home');
    return;
  }
  if (a.open === 'timer' && a.action === 'done') {
    openLink('timer');
    const t = byId(S.focus);
    const i = t ? t.steps.findIndex((x) => !x.done) : -1;
    if (t && i >= 0) void toggleStep(t, i);
    return;
  }
  if (a.open === 'timer' && a.action === 'more') {
    openLink('timer');
    if (!T.run) $<HTMLButtonElement>('#tMain').click();
    return;
  }
  if (a.open === 'pro' && a.action === 'later') return;
  openLink(a.open);
}

function widgetTask(t: Task): WidgetTask {
  return {
    id: t.id,
    title: t.title,
    next: t.steps.find((x) => !x.done)?.t ?? null,
    done: t.steps.filter((x) => x.done).length,
    total: t.steps.length,
    rest: stepsAfterNext(t),
  };
}

function publishWidgetsNow(): void {
  if (S.sample) {
    clearWidgets();
    return;
  }
  const nowList = S.tasks.filter((t) => isOpen(t, now()) && t.bucket === 'now');
  const f = byId(S.focus);
  const paused = !T.run && !T.done && T.left < T.total;
  publishWidgets({
    focus: f && !f.done ? widgetTask(f) : null,
    now: nowList.slice(0, 3).map(widgetTask),
    nowCount: nowList.length,
    timer: T.run || paused ? { state: T.run ? 'running' : 'paused', endsAt: T.end, left: T.left, total: T.total } : null,
  });
}

/** Trial reminder: scheduled from the store's own record, so it follows cancellations too. */
async function syncTrialReminder(): Promise<void> {
  if (!notify.available || !shop.available) return;
  await notify.trialReminder(await shop.trial().catch(() => null));
}

/** Links from widgets, the Lock Screen timer and notifications. */
/** Read what was done outside the app (widgets, Siri, notification buttons, a share) and catch up. */
async function readOutside(): Promise<void> {
  const ops = readInbox(await takeInbox(), now());
  if (!ops.length) return;
  let ticked: Task | null = null;
  let stones = 0;
  let added = 0;
  let draft = '';
  let start = false;
  for (const op of ops) {
    if (op.op === 'tick') {
      const t = S.sample ? null : tickFromOutside(S.tasks, op);
      if (!t) continue;
      t.touched = now();
      ticked = t;
      stones++;
      countStone(M, op.at);
      noteActivity(N, op.at, 'stone');
      tally('stone');
      tally('outside');
    } else if (op.op === 'add') added += addItems(offlineSort(op.text)).length;
    else if (op.op === 'draft') draft = draft ? `${draft}\n${op.text}` : op.text;
    else if (op.op === 'start') start = true;
    else {
      if (op.nid) noteOpened(N, op.nid);
      if (op.op === 'tonight') snoozed = op.task;
    }
  }
  if (stones) {
    snoozed = null;
    void notify.cancelSnooze();
  }
  saveNudge();
  saveMoments();
  if (stones || added) {
    persist();
    renderAll();
    if (stones) timerSide();
  }
  if (ticked) {
    const t = ticked;
    const next = nextStepOf(t);
    const n = `${stones === 1 ? 'That stone is' : `Those ${stones} stones are`} in.`;
    say(next ? `${n} Next: ${next}` : { txt: `${n} “${t.title}” is all crossed.`, act: ['Tick the task', () => finishTask(t)] }, { ttl: 10000 });
  } else if (added)
    say(
      `${added === 1 ? 'Your thought is' : `Your ${added} thoughts are`} in the piles. Move ${added === 1 ? 'it' : 'any of them'} where ${added === 1 ? 'it fits' : 'they fit'}.`,
    );
  if (draft) {
    openLink('add');
    const box = $<HTMLTextAreaElement>('#dumpText');
    box.value = box.value.trim() ? `${box.value.trim()}\n${draft}` : draft;
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (start) openLink('start');
}

function openLink(kind: string, id = ''): void {
  while (closeSheets()) {
    /* close everything */
  }
  if (kind === 'task' && byId(id)) openFocus(id);
  else if (kind === 'start') {
    openLink('timer');
    setTimeout(() => !T.run && $<HTMLButtonElement>('#tMain').click(), 500);
  } else if (kind === 'pick') openPick();
  else if (kind === 'timer') $('#sun').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  else if (kind === 'add') {
    $('#dumpP').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    $<HTMLTextAreaElement>('#dumpText').focus();
  } else if (kind === 'pro') void openPaywall();
}

/* ---------------- backup and sync ---------------- */

/* ---------------- optional sign-in ---------------- */

let account: Account;
let acBusy = false;
const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID ?? '').trim();

function makeAccount(): Account {
  const p = signInProvider();
  return new Account({
    // Google needs its client id; without one, sign-in simply isn't offered.
    provider: p === 'google' && !GOOGLE_CLIENT_ID ? null : p,
    api,
    nativeSignIn: (prov, nonce) => nativeSignIn(prov, nonce, GOOGLE_CLIENT_ID),
    synced: syncedSecret,
    backup: syncer,
    load: () => store.get('account', null),
    save: (a) => (a ? store.set('account', a, true) : store.remove('account')),
  });
}

const providerName = (p: string | undefined): string => (p === 'google' ? 'Google' : 'Apple');
const keychainName = (p: string | undefined): string => (p === 'google' ? 'your Google account' : 'your iCloud Keychain');

const APPLE_LOGO =
  '<svg viewBox="0 0 17 20" aria-hidden="true"><path fill="currentColor" d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9C3.5 4.8 1.8 5.8.9 7.4c-1.9 3.2-.5 8 1.3 10.6.9 1.3 1.9 2.7 3.3 2.6 1.3-.1 1.8-.9 3.4-.9s2 .9 3.4.8c1.4 0 2.3-1.3 3.2-2.6 1-1.5 1.4-2.9 1.4-3-.1 0-2.8-1-2.8-4.3zM11.5 3c.7-.9 1.2-2 1.1-3.2-1 0-2.3.7-3 1.6-.7.8-1.2 2-1.1 3.1 1.1.1 2.3-.6 3-1.5z"/></svg>';
const GOOGLE_LOGO =
  '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.6 9.2c0-.6-.1-1.2-.2-1.7H9v3.3h4.8a4.1 4.1 0 0 1-1.8 2.7v2.2h2.9c1.7-1.6 2.7-3.9 2.7-6.5z"/><path fill="#34A853" d="M9 18c2.4 0 4.5-.8 6-2.2l-2.9-2.2c-.8.5-1.8.9-3.1.9-2.3 0-4.3-1.6-5-3.7H1v2.3A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M4 10.8a5.4 5.4 0 0 1 0-3.6V4.9H1a9 9 0 0 0 0 8.2l3-2.3z"/><path fill="#EA4335" d="M9 3.6c1.3 0 2.5.5 3.4 1.3l2.6-2.6A9 9 0 0 0 1 4.9l3 2.3c.7-2.1 2.7-3.6 5-3.6z"/></svg>';

function acMsg(text: string, isError = false): void {
  const m = document.getElementById('acMsg');
  if (!m) return;
  m.textContent = text;
  m.classList.toggle('err', isError);
}

function drawAccount(): void {
  $('#acSec').hidden = !api.enabled || !account.available;
  if ($('#acSec').hidden) return;
  const box = $('#acBody');
  const st = account.state;
  if (!st.signedIn) {
    const p = signInProvider();
    const btn =
      p === 'google'
        ? `<button class="btn sso google" id="acIn">${GOOGLE_LOGO}<span>Sign in with Google</span></button>`
        : `<button class="btn sso apple" id="acIn">${APPLE_LOGO}<span>Sign in with Apple</span></button>`;
    box.innerHTML = `<p class="sub">Sign in so a new phone can open your backup without typing the recovery code. Lilypip works the same without it.</p>
<div class="sheetbtns">${btn}</div>
<p class="fine">We don’t keep your name or email. Your recovery code is saved in ${keychainName(p ?? undefined)}, never on our server.</p>
<p class="pmsg" id="acMsg" role="status"></p>`;
    return;
  }
  const kept = syncer.on
    ? `Your recovery code is saved in ${keychainName(st.provider)}, so a new phone signed in the same way can open your backup.`
    : `When you turn on backup, its recovery code is saved in ${keychainName(st.provider)} too.`;
  box.innerHTML = `<p class="bkst"><i class="dot ok" aria-hidden="true"></i><span>Signed in with ${providerName(st.provider)}.</span></p>
<p class="fine">${esc(kept)}</p>
<div class="sheetbtns"><button class="btn line" id="acOut">Sign out</button></div>
<p class="pmsg" id="acMsg" role="status"></p>
<button class="linkbtn" id="acDel">Delete my account</button>`;
}

function accountErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'signin_unavailable') return 'Sign-in isn’t available just now. Please try again later.';
    if (e.kind === 'offline' || e.kind === 'unavailable') return 'Couldn’t reach Lilypip’s server. Check your connection and try again.';
    if (e.code === 'unauthorized' || e.code === 'bad_request') return 'That sign-in didn’t go through. Please try again.';
  }
  return 'Something went wrong. Please try again.';
}

async function accountClick(id: string, btn: HTMLButtonElement): Promise<void> {
  if (acBusy) return;
  if (id === 'acDel') return askDeleteAccount();
  acBusy = true;
  btn.disabled = true;
  acMsg('');
  try {
    if (id === 'acIn') {
      const r = await account.signIn();
      drawAccount();
      if (bkView === 'main') drawBackup();
      if (r.restored !== null)
        toast(r.restored ? `Signed in. Restored ${r.restored} task${r.restored === 1 ? '' : 's'} from your backup.` : 'Signed in. Your backup is on.');
      else if (r.restoreFailed) toast('Signed in. Your saved backup couldn’t be opened, so you can start a new one.');
      else toast('Signed in.');
      $('#acOut').focus();
    } else if (id === 'acOut') {
      await account.signOut();
      drawAccount();
      toast('Signed out. Your tasks stay on this phone.');
      $('#acIn').focus();
    }
  } catch (e) {
    btn.disabled = false;
    if (!(e instanceof SignInCanceled)) acMsg(accountErrorText(e), true);
  } finally {
    acBusy = false;
  }
}

function askDeleteAccount(): void {
  const st = account.state;
  const apple = st.provider === 'apple';
  ask(
    'Delete your account?',
    `<p class="sub">This deletes your Lilypip account and signs out every phone. The recovery code saved in ${keychainName(st.provider)} is removed too.</p>
<p class="fine">Your tasks and your backup stay. To delete those, use “Delete my data”.${apple ? ' Apple will ask you to confirm.' : ''}</p>`,
    [
      {
        label: 'Delete my account',
        kind: 'danger',
        run: async (b) => {
          b.textContent = 'Deleting…';
          try {
            await account.deleteAccount();
          } catch (e) {
            b.textContent = 'Delete my account';
            if (!(e instanceof SignInCanceled)) $('#askMsg').textContent = accountErrorText(e);
            return;
          }
          closeSheets();
          drawAccount();
          toast('Your account is deleted.');
        },
      },
      { label: 'Keep my account', kind: 'line', run: () => void closeSheets() },
    ],
  );
}

let syncer: Syncer;
let bkView: 'main' | 'code' | 'join' = 'main';
let bkCode = '';
let bkBusy = false;

function makeSyncer(): Syncer {
  return new Syncer({
    transport: { sync: (r) => api.sync(r), deleteSpace: (a) => api.deleteSpace(a) },
    secrets,
    loadState: () => store.get<unknown>('sync', null),
    saveState: (st) => (st ? store.set('sync', st) : store.remove('sync')),
    tasks: () => (S.sample ? [] : S.tasks),
    setTasks: (tasks) => {
      if (S.sample) {
        S.sample = false;
        S.focus = null;
      }
      S.tasks = tasks;
      if (S.focus && !byId(S.focus)) setFocus(null);
      store.set('tasks', S.tasks);
      store.set('used', true);
      renderAll();
      publishWidgetsNow();
    },
    canWrite: () => isPro(),
    now,
    onStatus: () => {
      refreshSaveStatus();
      if (!$('#setOv').hidden && bkView === 'main' && !bkBusy) drawBackup();
    },
  });
}

function backupLine(): { cls: 'ok' | 'warn' | 'bad'; text: string } {
  const st = syncer.status;
  if (st.busy) return { cls: 'ok', text: 'Backing up…' };
  switch (st.problem) {
    case 'offline':
      return { cls: 'warn', text: 'Waiting for a connection. Your changes are safe on this phone.' };
    case 'pro':
      return { cls: 'warn', text: 'Paused: backing up new changes needs Pro. Your backup can still be restored.' };
    case 'gone':
      return { cls: 'bad', text: 'This backup was deleted from another phone. Your tasks are still here.' };
    case 'paused':
      return { cls: 'warn', text: 'Backup is paused for a little while. It picks up again on its own.' };
    case 'error':
      return { cls: 'warn', text: 'Couldn’t back up just now. Pip will try again.' };
    default:
      return { cls: 'ok', text: st.lastOk ? `Backed up ${agoLabel(st.lastOk)}.` : 'Backup is on.' };
  }
}

function agoLabel(t: number): string {
  const m = Math.round((now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return whenLabel(t).toLowerCase();
}

function bkMsg(text: string, isError = false): void {
  const m = document.getElementById('bkMsg');
  if (!m) return;
  m.textContent = text;
  m.classList.toggle('err', isError);
}

function drawBackup(): void {
  const box = $('#bkBody');
  if (bkView === 'code') {
    box.innerHTML = `<p class="sub">This is your <b>recovery code</b>. It’s the only way to open your backup on another phone, and no one at Lilypip can see it or reset it.</p>
<p class="code" id="bkCode">${bkCode
      .split('-')
      .map((g, i, a) => `<span>${esc(g)}${i < a.length - 1 ? '-' : ''}</span>`)
      .join('<wbr>')}</p>
<div class="sheetbtns"><button class="btn line" id="bkCopy">Copy code</button><button class="btn tom" id="bkSaved">I’ve saved it</button></div>
<p class="fine">Keep it somewhere safe, like your password manager. Anyone with this code can read your backup.</p>
<p class="pmsg" id="bkMsg" role="status"></p>`;
    return;
  }
  if (bkView === 'join') {
    box.innerHTML = `<p class="sub">Type the recovery code from your other phone. Tasks from the backup are added to any already here.</p>
<label class="fld" for="bkIn">Recovery code</label>
<input class="codein" id="bkIn" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="48" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" aria-describedby="bkMsg">
<p class="pmsg" id="bkMsg" role="status"></p>
<div class="sheetbtns"><button class="btn tom" id="bkJoinGo">Restore</button><button class="btn line" id="bkBack">Back</button></div>`;
    return;
  }
  if (!syncer.on) {
    box.innerHTML = `<p class="sub">Keep your tasks safe if you lose your phone, and the same on all your phones. They’re encrypted on this phone first, so no one else can read them. Not even us.</p>
<div class="sheetbtns"><button class="btn tom" id="bkOn">Turn on backup</button><button class="btn line" id="bkJoin">I have a recovery code</button></div>
<p class="pmsg" id="bkMsg" role="status"></p>`;
    return;
  }
  const line = backupLine();
  const st = syncer.status;
  const extra =
    st.problem === 'pro'
      ? '<button class="btn tom" id="bkPro">Go Pro</button>'
      : st.problem === 'gone'
        ? '<button class="btn tom" id="bkNew">Start a new backup</button>'
        : `<button class="btn line" id="bkNow"${st.busy ? ' disabled' : ''}>Back up now</button>`;
  box.innerHTML = `<p class="bkst"><i class="dot ${line.cls}" aria-hidden="true"></i><span>${esc(line.text)}</span></p>
${st.rescued ? `<p class="fine">Pip noticed ${st.rescued} task${st.rescued === 1 ? '' : 's'} missing on this phone and brought ${st.rescued === 1 ? 'it' : 'them'} back from your backup.</p>` : ''}
<div class="sheetbtns">${extra}${st.problem === 'gone' ? '' : '<button class="btn line" id="bkShow">Show recovery code</button>'}</div>
<p class="pmsg" id="bkMsg" role="status"></p>
<button class="linkbtn" id="bkOff">Turn off backup</button>`;
}

function syncErrorText(e: unknown): string {
  if (e instanceof SyncCodeError) return e.message;
  if (e instanceof ApiError) {
    if (e.code === 'not_found') return 'No backup matches this code. Check it and try again.';
    if (e.code === 'forbidden') return 'This code doesn’t open that backup.';
    if (e.code === 'pro_required') return 'Turning on backup needs Lilypip Pro.';
    if (e.code === 'sync_disabled') return 'Backup is paused for a little while. Please try again later.';
    if (e.kind === 'offline' || e.kind === 'unavailable') return 'Couldn’t reach Lilypip’s server. Check your connection and try again.';
  }
  return 'Something went wrong. Please try again.';
}

async function backupClick(id: string, btn: HTMLButtonElement): Promise<void> {
  if (bkBusy) return;
  const busy = async (label: string, fn: () => Promise<void>): Promise<void> => {
    bkBusy = true;
    const was = btn.textContent;
    btn.disabled = true;
    btn.textContent = label;
    bkMsg('');
    try {
      await fn();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = was;
      bkMsg(syncErrorText(e), true);
    } finally {
      bkBusy = false;
    }
  };
  switch (id) {
    case 'bkOn':
    case 'bkNew':
      if (!isPro()) {
        void openPaywall('Backup and sync are part of Lilypip Pro.');
        return;
      }
      return busy('Turning on…', async () => {
        if (id === 'bkNew') await syncer.disable(false);
        bkCode = await syncer.enable();
        void account.keepCode();
        bkView = 'code';
        drawBackup();
        $('#bkSaved').focus();
      });
    case 'bkJoin':
      bkView = 'join';
      drawBackup();
      $('#bkIn').focus();
      return;
    case 'bkBack':
      bkView = 'main';
      drawBackup();
      $('#bkJoin').focus();
      return;
    case 'bkJoinGo': {
      const code = $<HTMLInputElement>('#bkIn').value;
      return busy('Restoring…', async () => {
        const added = await syncer.join(code);
        void account.keepCode();
        bkView = 'main';
        drawBackup();
        toast(added ? `Restored ${added} task${added === 1 ? '' : 's'} from your backup.` : 'Backup is on. Your tasks will stay in step.');
      });
    }
    case 'bkCopy':
      try {
        await navigator.clipboard.writeText(bkCode);
        bkMsg('Copied.');
      } catch {
        const r = document.createRange();
        r.selectNodeContents($('#bkCode'));
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(r);
        bkMsg('Selected. Copy it from here.');
      }
      return;
    case 'bkSaved':
      bkView = 'main';
      bkCode = '';
      drawBackup();
      return;
    case 'bkShow':
      bkCode = (await syncer.code()) ?? '';
      bkView = 'code';
      drawBackup();
      $('#bkSaved').focus();
      return;
    case 'bkNow':
      bkMsg('');
      await syncer.run();
      drawBackup();
      return;
    case 'bkPro':
      void openPaywall('Backing up new changes is part of Lilypip Pro.');
      return;
    case 'bkOff':
      askTurnOff();
      return;
  }
}

function askTurnOff(): void {
  ask('Turn off backup?', '<p class="sub">Your tasks stay on this phone either way.</p>', [
    {
      label: 'Turn off on this phone',
      kind: 'line',
      run: async () => {
        await syncer.disable(false);
        closeSheets();
        drawBackup();
        toast('Backup is off on this phone. Your backup is still there for your other phones.');
      },
    },
    {
      label: 'Turn off and delete the backup',
      kind: 'danger',
      run: async () => {
        await syncer.disable(true);
        await account.forgetCode();
        closeSheets();
        drawBackup();
        toast('Backup deleted. Your tasks are still on this phone.');
      },
    },
    { label: 'Cancel', kind: 'line', run: () => void closeSheets() },
  ]);
}

/* ---------------- confirm sheet ---------------- */

interface AskButton {
  label: string;
  kind: 'tom' | 'line' | 'danger';
  run: (b: HTMLButtonElement) => void | Promise<void>;
}

let askButtons: AskButton[] = [];

function ask(title: string, bodyHtml: string, buttons: AskButton[]): void {
  askButtons = buttons;
  $('#askH').textContent = title;
  $('#askBody').innerHTML = bodyHtml;
  $('#askMsg').textContent = '';
  $('#askBtns').innerHTML = buttons.map((b, i) => `<button class="btn ${b.kind} wide" data-ask="${i}">${esc(b.label)}</button>`).join('');
  const last = $<HTMLButtonElement>(`[data-ask="${buttons.length - 1}"]`);
  openSheet($('#askOv'), last);
}

async function askClick(b: HTMLButtonElement): Promise<void> {
  const btn = askButtons[Number(b.dataset.ask)];
  if (!btn || b.disabled) return;
  const all = $$<HTMLButtonElement>('[data-ask]');
  all.forEach((x) => (x.disabled = true));
  try {
    await btn.run(b);
  } catch (e) {
    $('#askMsg').textContent = syncErrorText(e);
  } finally {
    all.forEach((x) => (x.disabled = false));
  }
}

/* ---------------- settings ---------------- */

async function drawAlerts(): Promise<void> {
  $('#ntSec').hidden = !notify.available;
  if (!notify.available) return;
  const perm = await notify.permission();
  const box = $<HTMLInputElement>('#ntTimer');
  box.checked = alertsOn() && perm !== 'denied';
  const note = $('#ntNote');
  const exact = $('#ntExact');
  exact.hidden = true;
  note.hidden = true;
  if (alertsOn() && perm === 'denied') {
    note.hidden = false;
    note.textContent = `Notifications are off for Lilypip. Turn them on in your phone’s Settings › ${platform === 'ios' ? 'Notifications' : 'Apps'} › Lilypip.`;
  } else if (alertsOn() && perm === 'granted' && !(await notify.exactAllowed())) {
    note.hidden = false;
    note.textContent = 'Your phone may deliver the alert a little late.';
    exact.hidden = false;
  }
}

function drawNudges(): void {
  $('#ndSec').hidden = !notify.available;
  $<HTMLInputElement>('#ndOn').checked = N.on;
  const sel = $<HTMLSelectElement>('#ndSlot');
  sel.value = String(N.slot);
  sel.disabled = !N.on;
}

function openSettings(): void {
  bkView = 'main';
  bkCode = '';
  $('#bkSec').hidden = !api.enabled;
  if (api.enabled) drawBackup();
  drawAccount();
  if (api.enabled && account.signedIn) void account.refresh().then(() => !$('#setOv').hidden && !acBusy && drawAccount());
  setLink('#setPrivacy', legalUrl('privacy'));
  setLink('#setTerms', legalUrl('terms'));
  const rate = storePage();
  $('#rateRow').hidden = !rate;
  setLink('#setRate', rate);
  $('#setVer').textContent = `Version ${__APP_VERSION__}`;
  tidySeparators($('#setVer').parentElement);
  openSheet($('#setOv'), $('#setClose'));
  void drawAlerts();
  drawNudges();
  void drawScroll();
  $('#ctRow').hidden = !countsOpen || S.sample;
  $<HTMLInputElement>('#ctOn').checked = C.yes === true;
  if (syncer.on) void syncer.run();
}

/** The scroll check: a switch on Android, a short how-to on iPhone, nothing in a browser. */
async function drawScroll(): Promise<void> {
  $('#scSec').hidden = platform === 'web';
  $('#scIphone').hidden = platform !== 'ios';
  $('#scAndroid').hidden = platform !== 'android';
  if (platform !== 'android') return;
  const s = await scrollCheck.status();
  $<HTMLInputElement>('#scOn').checked = s.on;
  $('#scAllow').hidden = !s.on || s.allowed;
  $('#scNote').textContent =
    s.on && !s.allowed
      ? 'One more step: find Lilypip in the list and allow usage access.'
      : 'Lilypip looks at whether a scrolling app, like Instagram, TikTok or YouTube, has been open. That stays on this phone and isn’t saved.';
}

function askDelete(): void {
  const items = [
    '<li>Your tasks, steps and wins on this phone</li>',
    syncer.on ? '<li>Your backup, on every phone that uses it</li>' : '',
    account.signedIn ? `<li>Your Lilypip account, and the recovery code saved in ${keychainName(account.state.provider)}</li>` : '',
    api.enabled ? '<li>What Lilypip’s server keeps about this phone: how many AI helps it has used</li>' : '',
    '<li>Your settings and any scheduled alerts</li>',
  ].join('');
  const keep = isPro()
    ? `<p class="fine">Your Pro purchase stays with this phone. Deleting data doesn’t cancel a subscription: do that in ${storeName()} settings.</p>`
    : '';
  ask('Delete my data?', `<p class="sub">This can’t be undone. It deletes:</p><ul class="dellist">${items}</ul>${keep}`, [
    {
      label: 'Delete everything',
      kind: 'danger',
      run: async (b) => {
        b.textContent = 'Deleting…';
        try {
          if (account.signedIn) await account.deleteAccount();
          if (api.enabled) await api.deleteMe();
          if (syncer.on) await syncer.disable(true);
        } catch (e) {
          if (e instanceof SignInCanceled) {
            b.textContent = 'Delete everything';
            return;
          }
          b.textContent = 'Delete everything';
          $('#askMsg').textContent = 'Couldn’t reach Lilypip’s server, so your data wasn’t deleted. Please try again when you’re online.';
          return;
        }
        if (T.iv) clearInterval(T.iv);
        await notify.clearAll();
        await takeInbox();
        await scrollCheck.set(false);
        await hideLiveTimer();
        clearWidgets();
        await sleep(500);
        await store.eraseUserData();
        location.reload();
      },
    },
    { label: 'Keep my data', kind: 'line', run: () => void closeSheets() },
  ]);
}

function wireSettings(): void {
  $('#setBtn').addEventListener('click', openSettings);
  $('#setClose').addEventListener('click', () => closeSheets());
  $('#setOv').addEventListener('click', (e) => {
    if ((e.target as Element).id === 'setOv') closeSheets();
  });
  $('#acBody').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[id]');
    if (b) void accountClick(b.id, b);
  });
  $('#bkBody').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[id]');
    if (b) void backupClick(b.id, b);
  });
  $('#bkBody').addEventListener('keydown', (e) => {
    if ((e.target as Element).id === 'bkIn' && (e as KeyboardEvent).key === 'Enter') {
      e.preventDefault();
      $<HTMLButtonElement>('#bkJoinGo').click();
    }
  });
  $('#ntTimer').addEventListener('change', async (e) => {
    const box = e.target as HTMLInputElement;
    if (box.checked) {
      store.set('alerts', true);
      if ((await notify.permission()) === 'prompt') await notify.ask();
    } else store.set('alerts', false);
    timerSide();
    await drawAlerts();
  });
  $('#scOn').addEventListener('change', async (e) => {
    const on = (e.target as HTMLInputElement).checked;
    await scrollCheck.set(on);
    if (on && (await notify.permission()) !== 'granted') await notify.ask();
    await drawScroll();
  });
  $('#scAllow').addEventListener('click', () => void scrollCheck.openAccess());
  $('#ctOn').addEventListener('change', (e) => setCounts((e.target as HTMLInputElement).checked));
  $('#ndOn').addEventListener('change', async (e) => {
    N.on = (e.target as HTMLInputElement).checked;
    N.asked ||= now();
    saveNudge();
    drawNudges();
    if (N.on && (await notificationStatus()) === 'prompt') await notify.ask();
    scheduleNudges();
  });
  $('#ndSlot').addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    N.slot = v === 'learn' ? 'learn' : Math.max(0, Math.min(SLOTS.length - 1, Number(v)));
    saveNudge();
    scheduleNudges();
  });
  $('#ntExact').addEventListener('click', async () => {
    await notify.allowExact();
    timerSide();
    await drawAlerts();
  });
  $('#delBtn').addEventListener('click', askDelete);
  $('#askBtns').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-ask]');
    if (b) void askClick(b);
  });
  $('#askOv').addEventListener('click', (e) => {
    if ((e.target as Element).id === 'askOv') closeSheets();
  });
}

/* ---------------- Lilypip Pro ---------------- */

function setPro(from: 'store' | 'server', on: boolean): void {
  const before = isPro();
  PRO[from] = on;
  store.set('pro', { store: PRO.store, server: PRO.server });
  if (before !== isPro()) {
    drawPro();
    wear(currentLook());
    renderPlan();
    if (isPro() && syncer?.status.problem === 'pro') void syncer.run();
  }
}

function drawPro(): void {
  const pro = isPro();
  const b = $('#proBtn');
  b.classList.toggle('is-pro', pro);
  $('#proLbl').textContent = pro ? 'Pro' : 'Go Pro';
  b.setAttribute('aria-label', pro ? 'Pro: manage your subscription' : 'Go Pro: get Lilypip Pro');
  $$('.prochip').forEach((c) => (c.hidden = pro));
}

/** After a purchase or restore: let the server confirm it, so the higher AI limit applies right away. */
async function confirmWithServer(): Promise<void> {
  if (!api.enabled) return;
  try {
    const me = await api.refreshPurchases();
    setPro('server', me.pro);
    drawQuota();
  } catch {
    /* the webhook will catch up */
  }
}

let plans: Plan[] = [];
let chosen = '';
let buying = false;
const storeName = (): string => (platform === 'android' ? 'Google Play' : 'App Store');

function proMsg(t: string): void {
  $('#proMsg').textContent = t;
}

function drawPlans(): void {
  const box = $('#plans');
  if (!plans.length) {
    box.innerHTML = '';
    $<HTMLButtonElement>('#proBuy').disabled = true;
    $('#proFine').textContent = '';
    return;
  }
  box.innerHTML = plans
    .map((p) => {
      const on = p.id === chosen;
      const title = p.kind === 'yearly' ? 'Yearly' : p.kind === 'monthly' ? 'Monthly' : 'Lifetime';
      const sub =
        p.kind === 'yearly'
          ? `${p.trialDays ? `${p.trialDays} days free, then ` : ''}${p.perMonth ? `just ${p.perMonth} a month` : 'billed yearly'}`
          : p.kind === 'monthly'
            ? 'Billed monthly, cancel anytime'
            : 'Pay once, keep Pro forever';
      const per = p.kind === 'yearly' ? '/year' : p.kind === 'monthly' ? '/month' : ' once';
      return `<button class="plan" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-plan="${esc(p.id)}">${p.kind === 'yearly' ? '<span class="tag">Best value</span>' : ''}<span class="dot" aria-hidden="true"></span><span class="pt"><b>${title}</b><small>${esc(sub)}</small></span><span class="pp">${esc(p.price)}<small>${per}</small></span></button>`;
    })
    .join('');
  const p = plans.find((x) => x.id === chosen)!;
  const buy = $<HTMLButtonElement>('#proBuy');
  buy.disabled = buying || !shop.available;
  buy.textContent = !shop.available
    ? 'Available in the iPhone and Android app'
    : buying
      ? 'Opening the store…'
      : p.kind === 'lifetime'
        ? `Buy lifetime for ${p.price}`
        : p.trialDays
          ? `Start ${p.trialDays}-day free trial`
          : `Subscribe for ${p.price}`;
  const renew =
    p.kind === 'lifetime'
      ? `One payment of ${p.price}. No subscription, nothing renews.`
      : `${p.trialDays ? `Free for ${p.trialDays} days, then ${p.price} per ${p.kind === 'yearly' ? 'year' : 'month'}. ` : `${p.price} per ${p.kind === 'yearly' ? 'year' : 'month'}. `}Renews automatically until you cancel. Cancel anytime in your ${storeName()} subscription settings at least 24 hours before the renewal date. Payment is charged to your ${storeName()} account${p.trialDays ? ' when the free trial ends' : ' when you confirm'}.`;
  $('#proFine').textContent = renew;
}

/** The terms and privacy pages: your own URLs if set, otherwise the pages the server hosts. */
function legalUrl(which: 'privacy' | 'terms'): string | undefined {
  const own = (which === 'privacy' ? import.meta.env.VITE_PRIVACY_URL : import.meta.env.VITE_TERMS_URL)?.trim();
  if (own) return own;
  return serverPage(which);
}

/** A public page on our server, if this build has one. */
function serverPage(path: string): string | undefined {
  const base = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');
  return base ? `${base}/${path}` : undefined;
}

/** The app's own page in this phone's store. On iPhone it needs the App Store id, set at build time. */
function storePage(): string | undefined {
  if (platform === 'android') return 'https://play.google.com/store/apps/details?id=app.unstuck.tasks';
  const id = (import.meta.env.VITE_APP_STORE_ID ?? '').trim();
  return platform === 'ios' && /^\d+$/.test(id) ? `https://apps.apple.com/app/id${id}?action=write-review` : undefined;
}

function setLink(id: string, url: string | undefined): void {
  const a = $<HTMLAnchorElement>(id);
  const ok = Boolean(url && /^https:\/\//.test(url));
  a.hidden = !ok;
  if (ok) a.href = url!;
  tidySeparators(a.parentElement);
}

/** Show a "·" between links only when there is something visible on both sides. */
function tidySeparators(row: HTMLElement | null): void {
  if (!row) return;
  const kids = [...row.children] as HTMLElement[];
  const isSep = (el: HTMLElement): boolean => el.tagName === 'SPAN' && el.getAttribute('aria-hidden') === 'true';
  const shown = (el: HTMLElement | undefined): boolean => Boolean(el && !el.hidden && !isSep(el) && el.textContent?.trim());
  let seenItem = false;
  let sepPending = null as HTMLElement | null;
  kids.forEach((el) => {
    if (isSep(el)) {
      el.hidden = true;
      if (seenItem && !sepPending) sepPending = el;
      return;
    }
    if (!shown(el)) return;
    if (sepPending) sepPending.hidden = false;
    sepPending = null;
    seenItem = true;
  });
}

async function openPaywall(why?: string): Promise<void> {
  if (isPro()) {
    void openManage();
    return;
  }
  tally('paywall');
  $('#proWhy').textContent = why ?? 'More help from Pip on the hard days.';
  proMsg('');
  setLink('#proTerms', legalUrl('terms'));
  setLink('#proPrivacy', legalUrl('privacy'));
  $('#proRestore').hidden = !shop.available;
  $('#plans').innerHTML = '<div class="skelrow"></div><div class="skelrow"></div><div class="skelrow"></div>';
  $<HTMLButtonElement>('#proBuy').disabled = true;
  openSheet($('#proOv'), $('#proClose'));
  try {
    plans = await shop.plans();
    if (!plans.length) proMsg('Plans aren’t available right now. Please try again later.');
  } catch {
    plans = [];
    proMsg('Couldn’t load prices. Check your connection and try again.');
  }
  chosen = (plans.find((p) => p.kind === 'yearly') ?? plans[0])?.id ?? '';
  drawPlans();
}

async function buySelected(): Promise<void> {
  if (buying || !chosen) return;
  buying = true;
  proMsg('');
  drawPlans();
  try {
    const r = await shop.buy(chosen);
    if (r === 'purchased') {
      tally('buy');
      setPro('store', true);
      closeSheets();
      fanfare();
      bigBurst();
      void confirmWithServer();
      const trial = notify.available ? await shop.trial().catch(() => null) : null;
      toast(trial ? 'Welcome to Pro. Pip will remind you 2 days before the trial ends.' : 'Welcome to Pro. Thank you for supporting Lilypip.');
      if (trial) {
        if ((await notify.permission()) === 'prompt') await notify.ask();
        await notify.trialReminder(trial);
      }
    } else if (r === 'pending') proMsg('Your purchase is waiting for approval. Pro switches on as soon as it goes through.');
  } catch (e) {
    proMsg(e instanceof StoreError ? e.message : 'The purchase didn’t go through. You haven’t been charged.');
  } finally {
    buying = false;
    drawPlans();
  }
}

async function restorePurchases(): Promise<void> {
  const b = $<HTMLButtonElement>('#proRestore');
  b.disabled = true;
  proMsg('Checking your purchases…');
  try {
    if (await shop.restore()) {
      setPro('store', true);
      closeSheets();
      toast('Pro restored. Welcome back.');
      void confirmWithServer();
    } else proMsg(`No Lilypip Pro purchase was found for this ${storeName()} account.`);
  } catch {
    proMsg('Couldn’t reach the store. Check your connection and try again.');
  } finally {
    b.disabled = false;
  }
}

async function openManage(): Promise<void> {
  const url = await shop.manageUrl().catch(() => null);
  if (url && /^https:\/\//.test(url)) window.open(url, '_blank', 'noopener');
  else toast(`You have Lilypip Pro. Thank you! Subscriptions can be managed in your ${storeName()} settings.`);
}

function wirePro(): void {
  $('#proBtn').addEventListener('click', () => void openPaywall());
  $('#proClose').addEventListener('click', () => closeSheets());
  $('#proOv').addEventListener('click', (e) => {
    if ((e.target as Element).id === 'proOv') closeSheets();
  });
  $('#proBuy').addEventListener('click', () => void buySelected());
  $('#proRestore').addEventListener('click', () => void restorePurchases());
  const box = $('#plans');
  box.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-plan]');
    if (!b || buying) return;
    chosen = b.dataset.plan!;
    drawPlans();
    box.querySelector<HTMLElement>(`[data-plan="${CSS.escape(chosen)}"]`)?.focus();
  });
  box.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key) || !plans.length || buying) return;
    e.preventDefault();
    const i = plans.findIndex((p) => p.id === chosen);
    const n = (i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1) + plans.length) % plans.length;
    chosen = plans[n]!.id;
    drawPlans();
    box.querySelector<HTMLElement>(`[data-plan="${CSS.escape(chosen)}"]`)?.focus();
  });
}

/* ---------------- remote config ---------------- */

async function loadRemoteConfig(): Promise<void> {
  const cfg = await api.config();
  if (!cfg) return;
  const wasPaused = aiPaused;
  aiPaused = !cfg.aiEnabled;
  const first = !countsOpen;
  countsOpen = cfg.countsEnabled === true;
  if (countsOpen && first) tally('open');
  void sendCounts();
  if (compareVersions(__APP_VERSION__, cfg.minAppVersion) < 0) banner('A newer version of Lilypip is ready. Update from the store to keep everything working.');
  else banner(cfg.banner);
  if (wasPaused !== aiPaused) {
    renderPlan();
    drawQuota();
  }
}

/* ---------------- start ---------------- */

export async function start(apiBase: string): Promise<void> {
  await store.initStorage();
  store.onSaveError(() => toast('Couldn’t save just now. Your changes are kept until the app closes.'));
  api = new Api({ baseUrl: apiBase, appVersion: __APP_VERSION__, platform, deviceCheck: deviceCheck() });
  shop = createStore({
    iosKey: import.meta.env.VITE_RC_IOS_KEY ?? '',
    androidKey: import.meta.env.VITE_RC_ANDROID_KEY ?? '',
    fake: import.meta.env.VITE_FAKE_STORE === '1',
  });
  const cachedPro = store.get<{ store: boolean; server: boolean } | null>('pro', null);
  PRO.store = cachedPro?.store === true;
  PRO.server = cachedPro?.server === true;

  S.tasks = pruneDone(reviveTasks(store.get<unknown>('tasks', [])));
  S.focus = store.get<string | null>('focus', null);
  if (!S.tasks.length && !store.get('used', false)) {
    S.tasks = sampleTasks();
    S.sample = true;
    S.focus = S.tasks[0]!.id;
  }
  if (S.focus && !byId(S.focus)) S.focus = null;
  if (!S.sample) restoreTimer();
  syncer = makeSyncer();
  account = makeAccount();
  N = reviveState(store.get<unknown>('nudge', null));
  C = reviveCounts(store.get<unknown>('counts', null), now());
  if (!store.get<unknown>('counts', null)) store.set('counts', C);
  M = reviveMoments(store.get<unknown>('moments', null), S.sample ? 0 : S.tasks.reduce((n, t) => n + t.steps.filter((x) => x.done).length, 0));
  if (!S.sample) noteActivity(N, now(), 'open');
  setSoundEnabled(store.get('sound', true));
  dark = store.get<boolean | null>('dark', null) ?? systemDark.matches;

  pipBase = $('#pipS').innerHTML.replace('<g id="lookS"></g>', '');
  wear(currentLook());
  wire();
  wirePro();
  wireSettings();
  drawPro();
  drawSound();
  applyTheme();
  drawDial();
  updateSun();
  drawTimerBtns();
  renderAll();
  refreshSaveStatus();
  drawQuota();
  hideNativeSplash();
  splash();
  // Pip greets after the notes from outside are in, so she names the right stone.
  void readOutside().finally(() => setTimeout(resumePip, 900));
  onInbox(() => void readOutside());
  void loadRemoteConfig();
  onOpenUrl((u) => openLink(u.host, u.pathname.replace(/^\//, '')));
  notify.onAction(onNotify);
  void notify.prepare();
  let opened = now();
  onAppState((active) => {
    if (active) {
      void readOutside();
      if (!$('#setOv').hidden) void drawScroll();
      tally('open');
    } else void sendCounts();
    // A new day may have started while the app was away: routines wake, due labels move on.
    if (active && shownDay !== dayString(now())) renderAll();
    if (!active) {
      if (opened) noteVisit(N, (now() - opened) / 6e4);
      opened = 0;
      void planNudgesNow();
    } else if (!S.sample) {
      opened = now();
      noteActivity(N, now(), 'open');
      scheduleNudges();
    }
  });
  if (notify.available && !S.sample && N.on)
    void notificationStatus()
      .then((st) => (st === 'prompt' ? quietNotifications() : false))
      .finally(scheduleNudges);
  void loadStarters();
  void adoptLiveTimer().then(timerSide);
  if (api.enabled)
    void syncer.init().then(() => {
      refreshSaveStatus();
      if (syncer.on) void syncer.run();
    });
  if (api.enabled)
    api.me().then((me) => {
      setPro('server', me.pro);
      drawQuota();
    }, drawQuota);
  if (shop.available) {
    shop
      .configure(api.deviceId)
      .then(async () => {
        shop.onChange((pro) => {
          setPro('store', pro);
          void syncTrialReminder();
        });
        setPro('store', await shop.isPro());
        void syncTrialReminder();
      })
      .catch(() => {
        /* offline: keep the cached Pro state */
      });
  }
}
