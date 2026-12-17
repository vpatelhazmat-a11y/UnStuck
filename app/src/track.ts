/**
 * Geometry for the river crossing: where each stepping stone sits, the dotted
 * trail between them, and where Pip stands. Pure functions, no DOM, so the
 * layout is the same every time and easy to test.
 */

export interface Point {
  x: number;
  y: number;
}

export interface StonePos extends Point {
  r: number;
  i: number;
  done: boolean;
}

export interface Layout {
  st: StonePos[];
  start: Point;
  end: Point;
  H: number;
  r: number;
  step: number;
  W: number;
}

/** Deterministic random numbers, so a stone's wobbly outline never jumps between renders. */
export function rng(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** `lift` pushes the river down to make room for Pip's speech bubble above it. */
export function layout(steps: ReadonlyArray<{ done: boolean }> | null, width: number, lift = 0): Layout {
  const W = width || 600;
  const sm = W < 560;
  const pad = sm ? 40 : 66;
  const n = steps ? steps.length : 0;
  const top = (sm ? 162 : 150) + Math.max(0, lift);
  const rowH = sm ? 86 : 100;
  const usable = W - 2 * pad;
  const minGap = sm ? 46 : 62;
  const per = Math.max(2, Math.floor(usable / minGap) + 1);
  const rows = Math.max(1, Math.ceil(n / per));
  const inRow = Math.min(n, per);
  const step = inRow > 1 ? usable / (inRow - 1) : 0;
  const r = Math.max(14, Math.min(sm ? 24 : 34, step ? step * 0.34 : 34));
  const st: StonePos[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / per);
    const c = i % per;
    const rev = row % 2 === 1;
    const x = n === 1 ? W / 2 : rev ? W - pad - c * step : pad + c * step;
    st.push({ x, y: top + row * rowH + Math.sin(i * 1.25) * 7, r, i, done: steps![i]!.done });
  }
  const lead = Math.min(step || 96, 96) * 0.75;
  const first = st[0];
  const last = st[n - 1];
  const start = { x: first ? Math.max(28, first.x - lead) : Math.max(28, pad * 0.55), y: first ? first.y : top };
  let end = { x: W - Math.max(28, pad * 0.55), y: top };
  if (last) {
    const rev = Math.floor((n - 1) / per) % 2 === 1;
    end = { x: Math.min(W - 28, Math.max(28, last.x + (rev ? -lead : lead))), y: last.y };
  }
  const H = (n ? top + (rows - 1) * rowH : top) + (n ? r : 60) + 34;
  return { st, start, end, H, r, step, W };
}

/** A soft, slightly irregular pebble outline. */
export function blob(cx: number, cy: number, rx: number, ry: number, seed: number, k = 8, j = 0.07): string {
  const r = rng(seed + 3);
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < k; i++) {
    const a = (i / k) * Math.PI * 2;
    const f = 1 + (r() * 2 - 1) * j;
    pts.push([cx + Math.cos(a) * rx * f, cy + Math.sin(a) * ry * f]);
  }
  let d = '';
  for (let i = 0; i < k; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % k]!;
    const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as const;
    d += i ? ` Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}` : `M${m[0].toFixed(1)} ${m[1].toFixed(1)}`;
  }
  const p = pts[0]!;
  const m = [(pts[0]![0] + pts[1]![0]) / 2, (pts[0]![1] + pts[1]![1]) / 2] as const;
  return `${d} Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}Z`;
}

export function trailPath(pts: Point[], L: Pick<Layout, 'step' | 'W'>): string {
  let d = `M${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const dx = b.x - a.x;
    if (Math.abs(dx) < (L.step || 60) * 0.5 && Math.abs(b.y - a.y) > 20) {
      const s = (a.x > L.W / 2 ? 1 : -1) * 54;
      d += ` C${(a.x + s).toFixed(1)} ${a.y.toFixed(1)} ${(b.x + s).toFixed(1)} ${b.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    } else {
      d += ` C${(a.x + dx / 2).toFixed(1)} ${a.y.toFixed(1)} ${(b.x - dx / 2).toFixed(1)} ${b.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    }
  }
  return d;
}

/** Pip stands on the last ticked stone, at the start, or on the far bank when everything is done. */
export function pipPos(steps: ReadonlyArray<{ done: boolean }> | null, width: number, lift = 0): Point {
  const L = layout(steps, width, lift);
  if (!steps || !steps.length) return { x: L.start.x, y: L.start.y + 10 };
  if (L.st.every((s) => s.done)) return { x: L.end.x - 8, y: L.end.y + 6 };
  let last = -1;
  L.st.forEach((s, i) => {
    if (s.done) last = i;
  });
  if (last < 0) return { x: L.start.x, y: L.start.y + 10 };
  const s = L.st[last]!;
  return { x: s.x, y: s.y - s.r * 0.3 };
}
