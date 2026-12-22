import { $, clicked, esc } from '../dom';
import { lookById, LOOKS, mayWear, nextThing, pondSvg, type Look } from '../pond';
import { isPro, proChanged } from '../pro';
import { moments } from '../progress';
import * as store from '../storage';
import { plural } from '../text';
import { openPaywall } from './paywall';

/** Pip's pond and what she wears, in the wins jar. */

/** Pip without anything on, for the previews. */
let plainPip = '';

export function wear(id: string): void {
  const { svg } = lookById(id);
  $('#lookS').innerHTML = svg;
  $('#lookP').innerHTML = svg;
}

/** The look in use. A Pro look comes off if Pro ends, and goes back on if it returns. */
export function currentLook(): Look {
  const picked = lookById(store.get<string>('look', 'none'));
  return mayWear(picked, moments.life, isPro()) ? picked : lookById('none');
}

export function drawPond(): void {
  const { life } = moments;
  const next = nextThing(life);
  $('#pond').innerHTML = pondSvg(life);
  $('#pondSub').textContent = life
    ? `${plural(life, 'stone')} crossed, ever. ${next ? `Next, at ${next.at}: ${next.name}.` : 'The pond has everything now.'}`
    : // A zero here would argue with the sample tasks' own count above it.
      `Cross your first stone and ${next?.name ?? 'something'} turns up.`;
  const on = currentLook();
  $('#looks').innerHTML = LOOKS.map((look) => {
    const unlocked = mayWear(look, life, isPro());
    const note = unlocked ? '' : `<small>${look.pro ? 'Pro' : `at ${look.at} stones`}</small>`;
    // A locked Pro look stays tappable, because it opens the Pro screen.
    const disabled = !unlocked && !look.pro ? ' disabled' : '';
    return `<button data-look="${look.id}" aria-pressed="${look === on}"${disabled}><svg viewBox="-34 -74 68 78" aria-hidden="true"${unlocked ? '' : ' opacity=".55"'}>${plainPip}${look.svg}</svg>${esc(look.name)}${note}</button>`;
  }).join('');
}

function pickLook(id: string): void {
  const look = lookById(id);
  if (!mayWear(look, moments.life, isPro())) {
    void openPaywall(`The ${look.name.toLowerCase()} is part of Pip’s Pro wardrobe.`);
    return;
  }
  store.set('look', look.id);
  wear(look.id);
  drawPond();
  document.querySelector<HTMLElement>(`#looks [data-look="${look.id}"]`)?.focus();
}

export function wireWardrobe(): void {
  plainPip = $('#pipS').innerHTML.replace('<g id="lookS"></g>', '');
  wear(currentLook().id);
  proChanged.on(() => wear(currentLook().id));
  $('#looks').addEventListener('click', (e) => {
    const id = clicked(e, '[data-look]')?.dataset.look;
    if (id) pickLook(id);
  });
}
