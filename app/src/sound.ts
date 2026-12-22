/** Small synthesized sounds. No audio files, no network. */

let ctx: AudioContext | null = null;
let enabled = true;

export function setSoundEnabled(on: boolean): void {
  enabled = on;
}

export function soundEnabled(): boolean {
  return enabled;
}

/** A phone call or another app's sound stops ours, and it stays stopped until it is asked to go on. */
function wake(c: AudioContext): void {
  if (c.state !== 'running') void c.resume().catch(() => {});
}

/** Browsers only allow audio after a tap; call this from a user gesture. */
export function unlockAudio(): void {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      ctx = new Ctor();
    }
    wake(ctx);
  } catch {
    /* no audio on this device */
  }
}

export function tone(f1: number, f2: number, dur: number, vol = 0.16, type: OscillatorType = 'sine', delay = 0): void {
  if (!enabled || !ctx) return;
  try {
    wake(ctx);
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f1, t0);
    o.frequency.exponentialRampToValueAtTime(f2, t0 + dur * 0.8);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  } catch {
    /* ignore */
  }
}

export const plip = (): void => {
  tone(620, 1240, 0.18, 0.14);
  tone(900, 1500, 0.12, 0.06, 'triangle', 0.05);
};
export const squeak = (): void => {
  tone(700, 1100, 0.12, 0.1, 'triangle');
  tone(1100, 800, 0.12, 0.08, 'triangle', 0.1);
};
export const chime = (): void => [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, f, 0.9, 0.13, 'sine', i * 0.16));
export const fanfare = (): void => [523.25, 659.25, 783.99, 659.25, 1046.5].forEach((f, i) => tone(f, f * 1.01, 0.5, 0.12, 'triangle', i * 0.11));

let river: { stop: () => void } | null = null;

/**
 * A quiet river: soft filtered noise that swells slowly. Made on the phone,
 * so it works offline and never loops audibly. Independent of the plips switch,
 * because the person asks for it by name.
 */
export function riverSound(on: boolean): boolean {
  river?.stop();
  river = null;
  if (!on) return false;
  unlockAudio();
  if (!ctx) return false;
  try {
    const c = ctx;
    const buf = c.createBuffer(1, c.sampleRate * 7, c.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.2;
    }
    // Blend the ends so the loop has no click.
    const n = Math.floor(c.sampleRate * 0.5);
    for (let i = 0; i < n; i++) d[i] = d[i]! * (i / n) + d[d.length - n + i]! * (1 - i / n);
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopEnd = buf.duration - 0.5;
    const low = c.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 900;
    const g = c.createGain();
    g.gain.setValueAtTime(0, c.currentTime);
    g.gain.linearRampToValueAtTime(0.22, c.currentTime + 2);
    const swell = c.createOscillator();
    swell.frequency.value = 0.07;
    const depth = c.createGain();
    depth.gain.value = 320;
    swell.connect(depth).connect(low.frequency);
    src.connect(low).connect(g).connect(c.destination);
    src.start();
    swell.start();
    river = {
      stop: () => {
        g.gain.cancelScheduledValues(c.currentTime);
        g.gain.setValueAtTime(g.gain.value, c.currentTime);
        g.gain.linearRampToValueAtTime(0, c.currentTime + 0.4);
        src.stop(c.currentTime + 0.45);
        swell.stop(c.currentTime + 0.45);
      },
    };
    return true;
  } catch {
    return false;
  }
}
