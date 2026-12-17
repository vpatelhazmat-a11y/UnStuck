/** Small synthesized sounds. No audio files, no network. */

let ctx: AudioContext | null = null;
let enabled = true;

export function setSoundEnabled(on: boolean): void {
  enabled = on;
}

export function soundEnabled(): boolean {
  return enabled;
}

/** Browsers only allow audio after a tap; call this from a user gesture. */
export function unlockAudio(): void {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    /* no audio on this device */
  }
}

export function tone(f1: number, f2: number, dur: number, vol = 0.16, type: OscillatorType = 'sine', delay = 0): void {
  if (!enabled || !ctx) return;
  try {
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
