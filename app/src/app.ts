import { LIMITS, clean, compareVersions, cut, type Energy, type Mode, type Spice, type SortItem } from '@unstuck/shared';
import { Api, ApiError } from './api';
import { deviceCheck } from './devicecheck';
import { $, $$, esc, reducedMotion, sleep } from './dom';
import {
  BUCKET_INFO,
  CHEER,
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
import { offlineSort, offlineSplit, starterSteps } from './offline';
import { StoreError, createStore, type Plan, type Store } from './purchases';
import { buzz, hideNativeSplash, onAppState, onBackButton, platform, setStatusBar } from './platform';
import { chime, fanfare, plip, setSoundEnabled, soundEnabled, squeak, tone, unlockAudio } from './sound';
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
  S.focus = id;
  if (!S.sample) store.set('focus', id);
}

function refreshSaveStatus(): void {
  $('#saveSt').textContent = S.sample ? 'Sample, not saved' : 'Saved on this device';
}

/* ---------------- sound button ---------------- */

function drawSound(): void {
  const on = soundEnabled();
  const b = $('#soundBtn');
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Sound on' : 'Sound off';
  $('#soundWave').style.display = on ? '' : 'none';
}

/* ---------------- AI with graceful fallbacks ---------------- */

function quotaNote(): string {
  const q = api.quota;
  if (!aiAvailable() || !q || !q.limit) return '';
  if (q.remaining <= 0) return 'Pip’s AI help is used up for now; it refills over the day.';
  return `${q.remaining} AI ${q.remaining === 1 ? 'help' : 'helps'} left today.`;
}

function drawQuota(): void {
  const base = aiAvailable() ? 'One thought per line or comma. Ctrl+Enter works too.' : 'Pip’s AI is offline, so sorting uses simple rules on your phone.';
  const q = quotaNote();
  $('#dumpNote').textContent = q ? `${base} ${q}` : base;
}

/** Explain a failed AI call in one gentle line, and say what happens instead. */
function explainFallback(e: unknown, instead: string): void {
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
  openSheet($('#careOv'), $('#careClose'));
}

/* ---------------- brain dump ---------------- */

let sorting = false;

async function sortDump(ev: Event): Promise<void> {
  ev.preventDefault();
  if (sorting) return;
  const box = $<HTMLTextAreaElement>('#dumpText');
  const text = box.value.trim();
  if (!text) {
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
  dropSample();
  const fresh: string[] = [];
  for (const it of items) {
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
    };
    S.tasks.push(t);
    fresh.push(t.id);
  }
  persist();
  box.value = '';
  btn.disabled = false;
  btn.textContent = 'Sort it into piles';
  btn.classList.remove('busy');
  sorting = false;
  renderAll();
  drawQuota();
  void flyIn(fresh, from);
  say(
    `Sorted ${fresh.length} ${fresh.length === 1 ? 'thing' : 'things'} into piles. ${usedAi ? 'Tap one and we’ll cross it together.' : 'Move any of them to the pile that fits.'}`,
  );
  maybeCare(concern);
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
  let steps: string[] | null = null;
  let concern = false;
  let viaAi = false;
  if (aiAvailable()) {
    try {
      const r = whole ? await api.breakdown({ task: t.title, spice: t.spice, mode: t.mode, done }) : await api.split({ task: t.title, step: t.steps[idx]!.t });
      steps = r.steps;
      concern = r.concern;
      viaAi = true;
    } catch (e) {
      explainFallback(e, whole ? 'Here’s a starter set you can edit.' : 'Here’s a simple split.');
    }
  }
  if (!steps) steps = whole ? starterSteps(t.title, t.spice, done) : offlineSplit(t.steps[idx]!.t);

  // The task may have been deleted or changed while we waited.
  const live = byId(t.id);
  if (live && steps.length) {
    const fresh = steps.map((x) => ({ t: cut(x, LIMITS.STEP_MAX), done: false, at: 0 }));
    if (whole) live.steps = [...live.steps.filter((s) => s.done), ...fresh];
    else if (live.steps[idx!] && !live.steps[idx!]!.done) live.steps.splice(idx!, 1, ...fresh);
    crackBoulder(false);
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

function bubbleDefault(t: Task | null): Say {
  if (!t) return { txt: 'Hi, I’m Pip. Pick something from your piles and we’ll cross it together.', act: ['Pick for me', () => openPick()] };
  if (!t.steps.length) return null;
  if (!t.steps.some((s) => !s.done)) return { txt: 'We made it across! Tick the whole task when you’re ready.', act: ['Tick the task', () => finishTask(t)] };
  return null;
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
  }
}

/* ---------------- theme ---------------- */

let dark = false;

function applyTheme(): void {
  document.documentElement.classList.toggle('dark', dark);
  const b = $('#themeBtn');
  b.setAttribute('aria-pressed', String(dark));
  b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  b.title = dark ? 'Light mode' : 'Dark mode';
  $('#themeMoon').style.display = dark ? 'none' : '';
  $('#themeSun').style.display = dark ? '' : 'none';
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
  }
  hopping = true;
  save(t, s.done ? { just: i } : {});
  hopping = false;
  const li = document.querySelector(`#fSteps li[data-i="${i}"]`);
  if (li && s.done) li.classList.add('popped');
  await hop(from, to);
  const left = t.steps.filter((x) => !x.done).length;
  if (s.done && !left) {
    fanfare();
    bigBurst();
    say({ txt: 'We made it across! Tick the whole task when you’re ready.', act: ['Tick the task', () => finishTask(t)] }, { ttl: 12000 });
  } else if (s.done) {
    const n = t.steps.find((x) => !x.done);
    say(CHEER[Math.floor(Math.random() * CHEER.length)]! + (n ? ` Next: ${n.t}` : ''), { ttl: 6000 });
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
  setFocus(null);
  save(t);
  say({ txt: `“${t.title}” is done. That’s a big pebble for the jar.`, act: ['See the jar', () => openWins()] }, { ttl: 8000 });
  toast(`Done: ${t.title}`, () => {
    t.done = false;
    delete t.doneAt;
    setFocus(t.id);
    save(t);
  });
}

/* ---------------- piles ---------------- */

function renderBoard(): void {
  $('#sampleNote').hidden = !S.sample;
  $('#board').innerHTML = BUCKET_INFO.map((b) => {
    const list = S.tasks.filter((t) => !t.done && t.bucket === b.k);
    const cards = list.length
      ? list
          .map((t) => {
            const n = t.steps.length;
            const d = t.steps.filter((s) => s.done).length;
            return `<article class="card${S.focus === t.id ? ' on' : ''}" data-id="${esc(t.id)}"><button class="tick" data-act="done" aria-label="Mark ${esc(t.title)} done" title="Mark done"></button><button class="open" data-act="open"><span class="t">${esc(t.title)}</span><span class="meta"><span class="en ${t.energy}" aria-hidden="true"><b></b><b></b><b></b></span>${ENERGY_LABEL[t.energy]}${t.minutes ? ` · ~${t.minutes} min` : ''}</span>${n ? `<span class="bar" role="img" aria-label="${d} of ${n} steps done"><b style="width:${Math.round((d / n) * 100)}%"></b></span>` : ''}</button></article>`;
          })
          .join('')
      : `<p class="empty">${b.k === 'now' ? 'Nothing urgent. Lovely.' : b.k === 'soon' ? 'Clear for now.' : 'Nothing waiting. Dream bigger?'}</p>`;
    return `<section class="col" data-b="${b.k}"><h3>${b.n} <small>${b.s}</small><i>${list.length}</i></h3><div class="cards">${cards}</div></section>`;
  }).join('');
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
  if ($<HTMLInputElement>('#bdOn').checked) bdIv = setInterval(checkIn, Number($<HTMLSelectElement>('#bdEvery').value) * 6e4);
}

/* ---------------- resume ---------------- */

function resumePip(): void {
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
  const open = S.tasks.filter((t) => !t.done);
  const win = pickTask(S.tasks, en);
  if (!win) {
    say('Nothing in your piles yet. Dump something in the notepad first.');
    $('#dumpText').focus();
    return;
  }
  picking = true;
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

function openWins(): void {
  const w = winsData(S.tasks);
  $('#winsSub').textContent =
    w.items.length || w.starts
      ? 'Small things moved today. That’s how big things move.'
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
  drawJar(w);
  openSheet($('#winsOv'), $('#winsClose'));
  if (w.items.length) setTimeout(() => tone(880, 1320, 0.1, 0.05), 300);
}

/* ---------------- sheets (dialogs) ---------------- */

let sheetReturn: HTMLElement | null = null;

function openSheet(ov: HTMLElement, first: HTMLElement): void {
  sheetReturn = document.activeElement as HTMLElement | null;
  ov.hidden = false;
  first.focus();
}

function closeSheets(): boolean {
  const open = $$('.ovl').filter((o) => !o.hidden);
  if (!open.length) return false;
  open.forEach((o) => (o.hidden = true));
  sheetReturn?.focus?.();
  sheetReturn = null;
  return true;
}

/** Keep keyboard focus inside an open sheet. */
function trapFocus(e: KeyboardEvent): void {
  if (e.key !== 'Tab') return;
  const ov = $$('.ovl').find((o) => !o.hidden);
  if (!ov) return;
  const items = $$<HTMLElement>('a[href],button:not([disabled]),textarea:not([hidden]),input,select', ov).filter((x) => x.offsetParent !== null);
  if (!items.length) return;
  const first = items[0]!;
  const last = items[items.length - 1]!;
  if (e.shiftKey && document.activeElement === first) {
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
      say('Paused. The sun will wait for you.', { ttl: 5000 });
      drawTimerBtns();
      updateSun();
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
    const n = t?.steps.find((s) => !s.done);
    say(n ? `Go. Only this stone: ${n.t}` : 'Go. Only the next tiny thing. Nothing else exists.', { ttl: 8000 });
    if (T.iv) clearInterval(T.iv);
    T.iv = setInterval(tick, 1000);
    drawTimerBtns();
    updateSun();
    tone(440, 660, 0.25, 0.1);
  });
  $('#tPlus').addEventListener('click', () => {
    T.total += 300;
    T.left += 300;
    T.end += 3e5;
    say('Five more minutes of sun. You’re rolling.', { ttl: 4000 });
    updateSun();
  });
  $('#tReset').addEventListener('click', () => {
    if (T.iv) clearInterval(T.iv);
    Object.assign(T, { total: 300, left: 300, run: false, done: false, iv: 0 });
    drawTimerBtns();
    updateSun();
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
  $('#winsBtn').addEventListener('click', openWins);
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
        save(t);
        openWins();
      }
    }
  });
  $('#winsCopy').addEventListener('click', async () => {
    const txt = winsText(winsData(S.tasks));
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
  $('#toDump').addEventListener('click', () => {
    $('#dumpP').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    setTimeout(() => $('#dumpText').focus({ preventScroll: true }), reduce ? 0 : 400);
  });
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
      return;
    }
    if (T.run) tick();
    void loadRemoteConfig();
  });
}

/* ---------------- Unstuck Pro ---------------- */

function setPro(from: 'store' | 'server', on: boolean): void {
  const before = isPro();
  PRO[from] = on;
  store.set('pro', { store: PRO.store, server: PRO.server });
  if (before !== isPro()) {
    drawPro();
    renderPlan();
  }
}

function drawPro(): void {
  const pro = isPro();
  const b = $('#proBtn');
  b.classList.toggle('is-pro', pro);
  $('#proLbl').textContent = pro ? 'Pro' : 'Go Pro';
  b.setAttribute('aria-label', pro ? 'Pro: manage your subscription' : 'Go Pro: get Unstuck Pro');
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

function setLink(id: string, url: string | undefined): void {
  const a = $<HTMLAnchorElement>(id);
  const ok = Boolean(url && /^https:\/\//.test(url));
  a.hidden = !ok;
  if (ok) a.href = url!;
}

async function openPaywall(why?: string): Promise<void> {
  if (isPro()) {
    void openManage();
    return;
  }
  $('#proWhy').textContent = why ?? 'More help from Pip on the hard days.';
  proMsg('');
  setLink('#proTerms', import.meta.env.VITE_TERMS_URL);
  setLink('#proPrivacy', import.meta.env.VITE_PRIVACY_URL);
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
      setPro('store', true);
      closeSheets();
      fanfare();
      bigBurst();
      toast('Welcome to Pro. Thank you for supporting Unstuck.');
      void confirmWithServer();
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
    } else proMsg(`No Unstuck Pro purchase was found for this ${storeName()} account.`);
  } catch {
    proMsg('Couldn’t reach the store. Check your connection and try again.');
  } finally {
    b.disabled = false;
  }
}

async function openManage(): Promise<void> {
  const url = await shop.manageUrl().catch(() => null);
  if (url && /^https:\/\//.test(url)) window.open(url, '_blank', 'noopener');
  else toast(`You have Unstuck Pro. Thank you! Subscriptions can be managed in your ${storeName()} settings.`);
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
  if (compareVersions(__APP_VERSION__, cfg.minAppVersion) < 0) banner('A newer version of Unstuck is ready. Update from the store to keep everything working.');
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
  setSoundEnabled(store.get('sound', true));
  dark = store.get('dark', false);

  wire();
  wirePro();
  drawPro();
  drawSound();
  applyTheme();
  drawDial();
  renderAll();
  refreshSaveStatus();
  drawQuota();
  hideNativeSplash();
  splash();
  requestAnimationFrame(() => setTimeout(resumePip, 900));
  void loadRemoteConfig();
  if (api.enabled)
    api.me().then((me) => {
      setPro('server', me.pro);
      drawQuota();
    }, drawQuota);
  if (shop.available) {
    shop
      .configure(api.deviceId)
      .then(async () => {
        shop.onChange((pro) => setPro('store', pro));
        setPro('store', await shop.isPro());
      })
      .catch(() => {
        /* offline: keep the cached Pro state */
      });
  }
}
