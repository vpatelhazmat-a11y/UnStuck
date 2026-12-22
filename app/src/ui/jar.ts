import { $, $$, clicked, esc } from '../dom';
import { isPro } from '../pro';
import { reopen } from '../progress';
import { shop } from '../services';
import { tone } from '../sound';
import { byId, save, state } from '../state';
import { rng } from '../track';
import { winsData, winsText, type Wins } from '../wins';
import { openPaywall } from './paywall';
import { openShare } from './shareWin';
import { openSheet } from './sheets';
import { toast } from './toast';
import { drawPond } from './wardrobe';

/** The jar of tiny wins: what was crossed today or this week. */

/** Days shown: 1 for today, 7 for the week. */
let days = 1;

export function openJar(showDays = 1): void {
  days = showDays;
  const wins = drawJarSheet();
  openSheet($('#winsOv'), $('#winsClose'));
  if (wins.items.length) setTimeout(() => tone(880, 1320, 0.1, 0.05), 300);
}

function drawJarSheet(): Wins {
  const wins = winsData(state.tasks, Date.now(), days);
  const week = days > 1;
  const empty = !wins.items.length && !wins.starts;
  $('#winsH').textContent = week ? 'This week’s jar' : 'Today’s jar';
  for (const b of $$('#winsSeg button')) b.setAttribute('aria-pressed', String(Number(b.dataset.d) === days));
  $('#winsPro').hidden = !week || isPro() || !shop.available;
  $('#winsSub').textContent = empty
    ? 'An empty jar is just a jar waiting. Opening this page counts as showing up.'
    : week
      ? 'All of this moved in seven days. Every stone is still crossed.'
      : 'Small things moved today. That’s how big things move.';
  $('#winsSum').innerHTML = summary(wins);
  $('#winsList').innerHTML = wins.items
    .map((w) =>
      w.kind === 'task'
        ? `<li><i></i><span>${esc(w.txt)}</span><button data-back="${esc(w.id)}">Put back</button></li>`
        : `<li class="st"><i></i><span>${esc(w.txt)}</span></li>`,
    )
    .join('');
  $('#copyBox').hidden = true;
  $('#winsShare').hidden = !wins.steps;
  drawPond();
  drawPebbles(wins);
  return wins;
}

/** "2 tasks finished, 5 stones crossed and 1 start of the sun." */
function summary(w: Wins): string {
  const count = (n: number, one: string, many: string): string => (n ? `<b>${n}</b> ${n === 1 ? one : many}` : '');
  const parts = [
    count(w.tasks, 'task finished', 'tasks finished'),
    count(w.steps, 'stone crossed', 'stones crossed'),
    count(w.starts, 'start of the sun', 'starts of the sun'),
  ].filter(Boolean);
  if (!parts.length) return 'Nothing in the jar yet. It fills as you go.';
  return `${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
}

/** One pebble for each win, stacked in rows from the bottom. The same wins always land in the same places. */
function drawPebbles(w: Wins): void {
  const pebbles = [
    ...Array.from({ length: w.tasks }, () => ({ r: 17, color: 'var(--tomato)' })),
    ...Array.from({ length: w.steps }, () => ({ r: 12, color: 'var(--cobalt)' })),
    ...Array.from({ length: w.starts }, () => ({ r: 10, color: 'var(--lemon)' })),
  ];
  const rand = rng(42);
  const left = 34;
  const right = 138;
  const top = 64;
  let x = left;
  let y = 174;
  let rowHeight = 0;
  let svg = '';
  for (const [i, { r, color }] of pebbles.slice(0, 70).entries()) {
    if (x + r * 2 > right) {
      x = left + rand() * 6;
      y -= rowHeight * 1.7;
      rowHeight = 0;
    }
    if (y < top) break;
    const cy = y - r + (rand() * 3 - 1.5);
    svg += `<circle class="peb" cx="${(x + r).toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" style="fill:${color};animation-delay:${(i * 0.06).toFixed(2)}s"/>`;
    x += r * 2 + 1 + rand() * 2;
    rowHeight = Math.max(rowHeight, r);
  }
  const glass =
    '<rect x="20" y="36" width="130" height="148" rx="32" style="fill:color-mix(in srgb,var(--ink) 5%,transparent);stroke:var(--ink)" stroke-width="4"/>';
  const lid =
    '<rect x="32" y="14" width="106" height="28" rx="11" style="fill:var(--cobalt)"/><path d="M40 72v84" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".55"/>';
  $('#jar').innerHTML = glass + svg + lid;
}

function putBack(id: string | undefined): void {
  const t = byId(id);
  if (!t) return;
  reopen(t);
  save(t);
  drawJarSheet();
  $('#winsClose').focus();
}

async function copyWins(): Promise<void> {
  const text = winsText(winsData(state.tasks, Date.now(), days), days);
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied. Go share a tiny win.');
  } catch {
    // No clipboard here: show the text, ready to copy by hand.
    const box = $<HTMLTextAreaElement>('#copyBox');
    box.value = text;
    box.hidden = false;
    box.select();
  }
}

export function wireJar(): void {
  $('#winsBtn').addEventListener('click', () => openJar());
  $('#winsSeg').addEventListener('click', (e) => {
    const button = clicked(e, '[data-d]');
    if (!button) return;
    days = Number(button.dataset.d);
    drawJarSheet();
  });
  $('#winsList').addEventListener('click', (e) => putBack(clicked(e, '[data-back]')?.dataset.back));
  $('#winsShare').addEventListener('click', () => openShare({ stones: winsData(state.tasks, Date.now(), days).steps, week: days > 1 }));
  $('#winsCopy').addEventListener('click', () => void copyWins());
  $('#winsProBtn').addEventListener('click', () => void openPaywall('More help from Pip, every day of the week.'));
}
