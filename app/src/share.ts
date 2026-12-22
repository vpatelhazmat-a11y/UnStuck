import { plural } from './text';

/**
 * "Share a win": a picture drawn on the phone with a count, Pip and the app's
 * name. What the person was working on stays off it unless they switch it on.
 * Nothing is uploaded; the picture goes only where the person sends it.
 */

export interface WinCard {
  /** The big number. */
  stones: number;
  /** "crossed" or "this week". */
  week: boolean;
  /** A whole task was finished, not just some stones. */
  done?: boolean;
  /** Only set when the person chose to show it. */
  title?: string;
  /** Pip's look, as SVG in her own space. */
  look: string;
}

export const CARD_W = 1080;
export const CARD_H = 1350;

export const cardHeadline = (c: Pick<WinCard, 'stones' | 'week'>): string => `${plural(c.stones, 'stone')} ${c.week ? 'this week' : 'crossed'}.`;
export const cardLine = (c: Pick<WinCard, 'title' | 'done'>): string =>
  c.title ? `“${c.title}” is done.` : c.done ? 'The thing I was avoiding is done.' : 'One tiny hop at a time.';

/** Break text into lines that fit. `width` measures a string. */
export function wrap(text: string, max: number, width: (s: string) => number, lines = 3): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (width(next) <= max || !line) line = next;
    else {
      out.push(line);
      line = w;
    }
  }
  if (line) out.push(line);
  if (out.length <= lines) return out;
  const kept = out.slice(0, lines);
  kept[lines - 1] = `${kept[lines - 1]!.replace(/[\s.,;:]+$/, '')}…`;
  return kept;
}

function pipImage(look: string): Promise<HTMLImageElement> {
  const body = document.querySelector('#pipS')?.innerHTML ?? '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-34 -74 68 78" width="680" height="780">${body.replace(/<g id="lookS">.*?<\/g>$/s, '')}${look}</svg>`;
  return new Promise((ok, no) => {
    const i = new Image();
    i.addEventListener('load', () => ok(i));
    i.addEventListener('error', () => no(new Error('Could not draw Pip')));
    i.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

export async function drawCard(cv: HTMLCanvasElement, c: WinCard): Promise<void> {
  cv.width = CARD_W;
  cv.height = CARD_H;
  const x = cv.getContext('2d');
  if (!x) throw new Error('No canvas');
  await Promise.all([document.fonts.load('900 150px Gabarito'), document.fonts.load('700 50px Gabarito')]).catch(() => {});
  const pip = await pipImage(c.look);

  x.fillStyle = '#2f45ff';
  x.fillRect(0, 0, CARD_W, CARD_H);
  x.fillStyle = '#2234d6';
  x.beginPath();
  x.arc(960, 90, 330, 0, 7);
  x.fill();

  x.fillStyle = '#fff';
  x.textBaseline = 'top';
  x.font = '900 158px Gabarito, system-ui, sans-serif';
  if ('letterSpacing' in x) (x as unknown as { letterSpacing: string }).letterSpacing = '-6px';
  let y = 90;
  for (const l of wrap(cardHeadline(c), 900, (s) => x.measureText(s).width)) {
    x.fillText(l, 84, y);
    y += 146;
  }
  x.font = '700 56px Gabarito, system-ui, sans-serif';
  if ('letterSpacing' in x) (x as unknown as { letterSpacing: string }).letterSpacing = '-1px';
  x.fillStyle = '#ffd84d';
  y += 26;
  for (const l of wrap(cardLine(c), 880, (s) => x.measureText(s).width)) {
    x.fillText(l, 88, y);
    y += 68;
  }

  // The river, its stones, and Pip on the last one.
  x.fillStyle = '#6f8cff';
  x.beginPath();
  x.moveTo(0, 1010);
  for (let i = 0; i <= 6; i++) x.quadraticCurveTo(i * 180 + 45, i % 2 ? 1040 : 980, (i + 0.5) * 180 + 90, 1010);
  x.lineTo(CARD_W, CARD_H);
  x.lineTo(0, CARD_H);
  x.fill();
  const stones = Math.max(1, Math.min(5, c.stones));
  const spot = (i: number): [number, number] => [800 - (i === stones - 1 ? 0 : 50 + (stones - 1 - i) * 160), 1090 + (i % 2) * 34 - ((stones - 1) % 2) * 34];
  for (let i = 0; i < stones; i++) {
    const [sx, sy] = spot(i);
    x.fillStyle = i === stones - 1 ? '#ffd84d' : '#fff';
    x.beginPath();
    x.ellipse(sx, sy, i === stones - 1 ? 150 : 62, i === stones - 1 ? 42 : 22, 0, 0, 7);
    x.fill();
  }
  const [px, py] = spot(stones - 1);
  x.drawImage(pip, px - 255, py - 558, 510, 585);

  x.fillStyle = '#fff';
  x.font = '900 84px Gabarito, system-ui, sans-serif';
  if ('letterSpacing' in x) (x as unknown as { letterSpacing: string }).letterSpacing = '-2px';
  x.textBaseline = 'alphabetic';
  x.fillText('lilypip', 84, 1282);
  x.font = '700 38px Gabarito, system-ui, sans-serif';
  if ('letterSpacing' in x) (x as unknown as { letterSpacing: string }).letterSpacing = '0px';
  x.fillStyle = '#14110f';
  x.textAlign = 'right';
  x.fillText('big tasks, tiny hops', CARD_W - 84, 1278);
  x.textAlign = 'left';
}

export const cardText = (c: WinCard, link: string): string => `${cardHeadline(c)} ${cardLine(c)}${link ? ` Pip helped: ${link}` : ''}`;
