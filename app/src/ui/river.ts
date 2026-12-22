import { $, esc, reducedMotion, replay } from '../dom';
import { inOrder } from '../inOrder';
import { BUCKET_INFO, ENERGY_LABEL, nextStep, stonesDone, type Step, type Task } from '../model';
import { POKE } from '../pipLines';
import { squeak } from '../sound';
import { focused, redrawn, type DrawOptions } from '../state';
import { blob, layout, pipPos, trailPath, type Layout, type Point, type StonePos } from '../track';

/**
 * The river: the stones to cross, Pip hopping along them, and the bubble she
 * speaks in. Where everything sits is worked out in track.ts.
 */

const SVG = 'http://www.w3.org/2000/svg';
const trackEl = $('#track');
const riverEl = $<SVGSVGElement>('#tr');

/** The size it was last drawn at. `lift` lowers the river to leave room for the bubble above it. */
const view = { width: 0, small: false, lift: 0 };
let liftQueued = false;
/** Where Pip last stood, and where she is heading while she's in the air. */
let pipAt: Point = { x: 0, y: 0 };
let landing: Point | null = null;
/** Quick ticks each get their hop, one after another. */
const hops = inOrder();

const stepsShown = (): Step[] | null => focused()?.steps ?? null;
const standing = (): Point => pipPos(stepsShown(), view.width, view.lift);
const pipScale = (): number => (view.small ? 0.8 : 1);
/** Numbers in SVG don't need more than a tenth of a pixel. */
const px = (n: number): string => n.toFixed(1);

/* ---------------- drawing ---------------- */

export function drawRiver(opts: DrawOptions = {}): void {
  view.width = trackEl.clientWidth || 600;
  view.small = view.width < 560;
  const t = focused();
  const L = layout(t ? t.steps : null, view.width, view.lift);
  riverEl.setAttribute('viewBox', `0 0 ${view.width} ${L.H.toFixed(0)}`);
  riverEl.style.height = `${L.H.toFixed(0)}px`;
  const whole = t && !t.steps.length;
  $('#pathG').innerHTML = !t ? '' : whole ? pathAroundBoulder(L) : `<path class="path" d="${trailPath([L.start, ...L.st, L.end], L)}"/>`;
  $('#stonesG').innerHTML = !t ? '' : whole ? boulder(L) : L.st.map((s) => stone(s, t, L, opts)).join('');
  $('#flagG').innerHTML = t ? flag(L, t.steps.length > 0 && !nextStep(t)) : '';
  if (!landing) placePip(standing());
  drawHeading(t);
  if (!bubbleHold) say(idleLine(), { quiet: true });
}

/** A task that isn't broken down yet is one big boulder in the way. */
const boulderSize = (L: Layout): { x: number; y: number; rx: number; ry: number } => {
  const rx = view.small ? 70 : 92;
  return { x: L.W / 2, y: L.start.y + 4, rx, ry: rx * 0.62 };
};

function pathAroundBoulder(L: Layout): string {
  const { x, y, rx } = boulderSize(L);
  return `<path class="path" d="M${L.start.x} ${L.start.y + 10} L${px(x - rx - 10)} ${y + 6} M${px(x + rx + 10)} ${y + 6} L${L.end.x} ${L.end.y + 10}"/>`;
}

function boulder(L: Layout): string {
  const { x, y, rx, ry } = boulderSize(L);
  const shadow = `<ellipse cx="${x}" cy="${px(y + ry * 0.7)}" rx="${px(rx * 1.02)}" ry="${px(ry * 0.3)}" fill="rgba(10,18,90,.35)"/>`;
  const crack = `<path class="crack" d="M${px(x - rx * 0.08)} ${px(y - ry * 0.95)} l${px(rx * 0.12)} ${px(ry * 0.35)} l-${px(rx * 0.16)} ${px(ry * 0.3)} l${px(rx * 0.1)} ${px(ry * 0.42)}"/>`;
  return `<g class="boulder" id="boulder">${shadow}<path class="bb" d="${blob(x, y, rx, ry, 7, 9, 0.09)}"/>${crack}<text x="${x}" y="${px(y + ry * 0.28)}">tap to crack</text></g>`;
}

function stone(s: StonePos, t: Task, L: Layout, opts: DrawOptions): string {
  const rx = s.r * 1.14;
  const ry = s.r * 0.74;
  const isNext = s.i === L.st.findIndex((x) => !x.done);
  const mark = s.done
    ? `<path class="ck" d="M${px(s.x - rx * 0.32)} ${px(s.y)} l${px(rx * 0.22)} ${px(ry * 0.34)} l${px(rx * 0.44)} -${px(ry * 0.62)}"/>`
    : `<text x="${px(s.x)}" y="${px(s.y + 1)}" style="font-size:${Math.min(17, s.r * 0.68).toFixed(0)}px">${s.i + 1}</text>`;
  const ringEl = isNext ? `<ellipse class="ring" cx="${px(s.x)}" cy="${px(s.y)}" rx="${px(rx)}" ry="${px(ry)}"/>` : '';
  const popIn =
    opts.pop && !reducedMotion()
      ? ` style="transform-box:fill-box;transform-origin:center;animation:boing .5s ${(s.i * 0.05).toFixed(2)}s cubic-bezier(.3,1.6,.5,1) backwards"`
      : '';
  const shadow = `<ellipse class="sh" cx="${px(s.x)}" cy="${px(s.y + ry * 0.45)}" rx="${px(rx * 1.02)}" ry="${px(ry * 0.8)}"/>`;
  return `<g class="stone${s.done ? ' done' : ''}${opts.just === s.i ? ' just' : ''}" data-i="${s.i}"${popIn}><title>${esc(t.steps[s.i]!.t)}</title>${shadow}<path class="sb" d="${blob(s.x, s.y, rx, ry, s.i * 7 + 1)}"/>${ringEl}${mark}</g>`;
}

function flag(L: Layout, won: boolean): string {
  const { x } = L.end;
  const y = L.end.y + 10;
  return `<g class="flag${won ? ' won' : ''}"><line class="po" x1="${x}" y1="${y}" x2="${x}" y2="${y - 50}"/><path class="fl" d="M${x} ${y - 50} l30 9 l-30 9z"/></g>`;
}

/** The task's name, its tags and the "Next" line above the river. */
function drawHeading(t: Task | null): void {
  $('#sTitle').textContent = t ? t.title : 'Nothing picked yet';
  const meta = $('#sMeta');
  const next = $('#sNext');
  next.hidden = !t;
  if (!t) {
    meta.textContent = 'Pick something to cross.';
    return;
  }
  const all = t.steps.length;
  const done = stonesDone(t);
  const bucket = BUCKET_INFO.find((b) => b.k === t.bucket)!;
  const progress = !all ? 'No stones yet' : done === all ? `All ${all} stones crossed` : `Stone ${done + 1} of ${all}`;
  meta.innerHTML = `<span class="tag${t.bucket === 'now' ? ' hot' : ''}">${bucket.n}</span><span class="tag">${ENERGY_LABEL[t.energy]}</span><span class="tag num">${progress}</span>${t.minutes ? `<span>about ${t.minutes} min</span>` : ''}`;
  const step = nextStep(t);
  if (step) next.innerHTML = `<span class="mk">Next</span>${esc(step.t)}`;
  else if (all) next.innerHTML = '<span class="mk">Done</span>Every stone crossed. Tick the task off.';
  else next.innerHTML = '<span class="mk">First</span>Crack it into stones, or add the tiniest first step.';
}

export function crackBoulder(on: boolean): void {
  document.getElementById('boulder')?.classList.toggle('cracking', on);
}

/* ---------------- Pip’s speech bubble ---------------- */

export interface Line {
  text: string;
  /** A button in the bubble. */
  act?: [label: string, run: () => void];
}

/** While this runs, the bubble keeps what Pip just said. After that she goes back to her idle line, or goes quiet. */
let bubbleHold: ReturnType<typeof setTimeout> | undefined;
let onBubbleButton: (() => void) | undefined;
let idleLine: () => Line | null = () => null;

/** What Pip says when nothing else is going on. */
export function setIdleLine(fn: () => Line | null): void {
  idleLine = fn;
}

/** Let the next drawing replace what Pip is saying. */
export function releaseBubble(): void {
  clearTimeout(bubbleHold);
  bubbleHold = undefined;
}

/** Pip says something. `quiet` lines don't animate or hold the bubble. */
export function say(line: Line | string | null, { quiet = false, ttl = 7000 }: { quiet?: boolean; ttl?: number } = {}): void {
  const bubble = $('#bubble');
  bubble.hidden = !line;
  if (!line) {
    if (view.lift) makeRoom(0, 0);
    return;
  }
  const { text, act } = typeof line === 'string' ? { text: line } : line;
  $('#bTxt').textContent = text;
  // "Sit with Pip" covers the river, so she repeats it there.
  if (!quiet) $('#sitSay').textContent = text;
  const button = $('#bAct');
  button.hidden = !act;
  button.textContent = act?.[0] ?? '';
  onBubbleButton = act?.[1];
  if (!quiet) {
    replay(bubble, 'fresh');
    clearTimeout(bubbleHold);
    bubbleHold = setTimeout(() => {
      bubbleHold = undefined;
      drawRiver();
    }, ttl);
  }
  if (view.width) placeBubble(landing ?? standing());
}

function placeBubble(p: Point): void {
  const bubble = $('#bubble');
  const w = bubble.offsetWidth || 260;
  const h = bubble.offsetHeight || 70;
  const riverTop = riverEl.getBoundingClientRect().top - trackEl.getBoundingClientRect().top || 0;
  const top = riverTop + p.y - 54 * pipScale() - 10;
  const steps = stepsShown();
  const open = steps ? layout(steps, view.width, view.lift).st.filter((s) => !s.done) : [];
  // Of three places around Pip, take the one that hides the fewest open stones.
  let left = 8;
  let fewest = Infinity;
  for (const x of [p.x - 40, p.x - w + 40, p.x - w / 2]) {
    const l = Math.max(8, Math.min(view.width - w - 8, x));
    const hidden = open.filter((s) => s.x > l - s.r && s.x < l + w + s.r && s.y + riverTop > top - h - s.r && s.y + riverTop < top + s.r).length;
    if (hidden < fewest) {
      fewest = hidden;
      left = l;
    }
  }
  bubble.style.left = `${left}px`;
  bubble.style.top = `${top}px`;
  bubble.style.setProperty('--tx', `${Math.max(22, Math.min(w - 22, p.x - left))}px`);
  makeRoom(top, h);
}

/**
 * Never let the bubble cover the task's title or the "Next" line: if it would,
 * lower the river just enough, and raise it again when the bubble gets smaller
 * or goes away.
 */
function makeRoom(bubbleBottom: number, height: number): void {
  const headingEnd = $('#focus .fhead').getBoundingClientRect().bottom;
  const bubbleTop = trackEl.getBoundingClientRect().top + bubbleBottom - height;
  const overlap = $('#bubble').hidden ? -Infinity : headingEnd + 10 - bubbleTop;
  let lift = view.lift;
  if (overlap > 0) lift = Math.min(260, lift + Math.ceil(overlap));
  else if (lift > 0 && overlap < -24) lift = Math.max(0, lift + Math.ceil(overlap) + 10);
  if (Math.abs(lift - view.lift) < 3 || liftQueued) return;
  liftQueued = true;
  requestAnimationFrame(() => {
    liftQueued = false;
    view.lift = lift;
    drawRiver();
  });
}

/* ---------------- hopping ---------------- */

function placePip(p: Point): void {
  pipAt = p;
  $('#pip').style.transform = `translate(${px(p.x)}px,${px(p.y)}px) scale(${pipScale()})`;
  placeBubble(p);
}

export const isHopping = (): boolean => landing !== null;

/** Make a change that moves Pip, and hop her to where she ends up. The change is made at once, even if she's still in the air. */
export async function hopAfter(change: () => void): Promise<void> {
  // Set before the change draws the river, so she isn't put down at the end before the hop.
  landing ??= pipAt;
  change();
  await hops(() => hop(pipAt, standing()));
}

function hop(from: Point, to: Point): Promise<void> {
  return new Promise((resolve) => {
    const land = (): void => {
      landing = null;
      placePip(to);
      resolve();
    };
    const far = Math.hypot(to.x - from.x, to.y - from.y);
    if (reducedMotion() || far < 1) return land();
    landing = to;
    const height = Math.max(30, Math.min(110, far * 0.55));
    const frames = 16;
    const path = Array.from({ length: frames + 1 }, (_, i): Keyframe => {
      const u = i / frames;
      const x = from.x + (to.x - from.x) * u;
      const y = from.y + (to.y - from.y) * u - Math.sin(Math.PI * u) * height;
      // Squash at take-off and landing.
      const squash = i === 0 ? 0.84 : i === frames ? 0.86 : 1;
      return { transform: `translate(${px(x)}px,${px(y)}px) scale(${(pipScale() * (2 - squash)).toFixed(3)},${(pipScale() * squash).toFixed(3)})` };
    });
    const flight = $('#pip').animate(path, { duration: Math.min(820, 360 + far * 1.3), easing: 'ease-in-out' });
    placeBubble(to);
    flight.addEventListener('cancel', land);
    flight.addEventListener('finish', () => {
      ripple(to);
      land();
    });
  });
}

function ripple(p: Point): void {
  const el = document.createElementNS(SVG, 'ellipse');
  const attributes = { cx: p.x, cy: p.y + 2, rx: 24, ry: 9, fill: 'none', 'stroke-width': 3 };
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
  el.style.cssText = 'stroke:var(--lemon);transform-box:fill-box;transform-origin:center';
  $('#ringsG').appendChild(el);
  el.animate(
    [
      { transform: 'scale(.6)', opacity: 1 },
      { transform: 'scale(2)', opacity: 0 },
    ],
    { duration: 700, easing: 'cubic-bezier(.2,.7,.3,1)' },
  ).onfinish = () => el.remove();
}

function boop(): void {
  squeak();
  if (!reducedMotion())
    $('#pip .bob').animate(
      [
        { transform: 'translateY(0) scale(1,1)' },
        { transform: 'translateY(-20px) scale(.9,1.12)' },
        { transform: 'translateY(0) scale(1.16,.84)' },
        { transform: 'translateY(0) scale(1,1)' },
      ],
      { duration: 520, easing: 'ease-out' },
    );
  say(POKE[Math.floor(Math.random() * POKE.length)]!, { ttl: 3500 });
}

export function wireRiver(): void {
  redrawn.on(drawRiver);
  $('#pip').addEventListener('click', boop);
  $('#bAct').addEventListener('click', (e) => {
    // Or the click would also close the "Pick for me" menu that the button may open.
    e.stopPropagation();
    onBubbleButton?.();
  });
  new ResizeObserver(() => {
    if (trackEl.clientWidth !== view.width) drawRiver();
  }).observe(trackEl);
}
