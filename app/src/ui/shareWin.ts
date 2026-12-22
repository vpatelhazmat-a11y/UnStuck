import { $ } from '../dom';
import { serverPage } from '../links';
import { shareImage } from '../native';
import { moments, saveMoments } from '../progress';
import { cardText, drawCard, type WinCard } from '../share';
import { tally } from '../totals';
import { closeWhenDone, openSheet } from './sheets';
import { toast } from './toast';
import { currentLook } from './wardrobe';

/** The "share a win" sheet. The picture itself is drawn in share.ts. */

let card: WinCard | null = null;
/** The finished task's name. It goes on the picture only if the person switches it on. */
let taskTitle = '';

export function openShare(win: Omit<WinCard, 'look' | 'title'>, title = ''): void {
  card = { ...win, look: currentLook().svg };
  taskTitle = title;
  $<HTMLInputElement>('#shareName').checked = false;
  $('#shareNameRow').hidden = !title;
  $('#shareMsg').textContent = '';
  openSheet($('#shareOv'), $('#shareGo'));
  void drawPreview();
}

async function drawPreview(): Promise<void> {
  if (!card) return;
  card.title = $<HTMLInputElement>('#shareName').checked ? taskTitle : undefined;
  try {
    await drawCard($<HTMLCanvasElement>('#shareCv'), card);
  } catch {
    $('#shareMsg').textContent = 'The picture didn’t draw this time. Copy as text still works from the jar.';
  }
}

async function send(): Promise<void> {
  if (!card) return;
  const png = $<HTMLCanvasElement>('#shareCv').toDataURL('image/png');
  const how = await shareImage(png, cardText(card, serverPage('get') ?? ''));
  if (how === 'canceled') return;
  if (how === 'failed') {
    $('#shareMsg').textContent = 'That didn’t open. Try once more?';
    return;
  }
  tally('share');
  moments.shy = 0;
  saveMoments();
  closeWhenDone($('#shareOv'));
  if (how === 'saved') toast('Saved the picture to your downloads.');
}

export function wireShare(): void {
  $('#shareName').addEventListener('change', () => void drawPreview());
  $('#shareGo').addEventListener('click', () => void send());
}
