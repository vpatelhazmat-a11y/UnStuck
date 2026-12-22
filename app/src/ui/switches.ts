import { $, reducedMotion } from '../dom';
import { setStatusBar } from '../platform';
import { plip, setSoundEnabled, soundEnabled, unlockAudio } from '../sound';
import * as store from '../storage';

/** Light or dark, and sound on or off: the buttons at the top, and the same two switches in Settings, where phones find them. */

let dark = false;
/** Until someone picks light or dark themselves, the app follows their phone. */
const phoneIsDark = matchMedia('(prefers-color-scheme: dark)');
const picked = (): boolean | null => store.get<boolean | null>('dark', null);

function drawTheme(): void {
  document.documentElement.classList.toggle('dark', dark);
  const button = $('#themeBtn');
  button.setAttribute('aria-pressed', String(dark));
  button.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  button.title = dark ? 'Light mode' : 'Dark mode';
  $('#themeMoon').style.display = dark ? 'none' : '';
  $('#themeSun').style.display = dark ? '' : 'none';
  $<HTMLInputElement>('#stDark').checked = dark;
  setStatusBar(dark);
}

function flipTheme(): void {
  dark = !dark;
  store.set('dark', dark);
  drawTheme();
}

/** Flip the theme with the new one growing out of the button, where the browser can do that. */
function flipThemeFrom(button: HTMLElement): void {
  if (reducedMotion() || !('startViewTransition' in document)) return flipTheme();
  const box = button.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document
    .startViewTransition(flipTheme)
    .ready.then(() =>
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 560, easing: 'cubic-bezier(.7,0,.2,1)', pseudoElement: '::view-transition-new(root)' },
      ),
    )
    .catch(() => {
      /* The browser skipped the animation. The theme changed all the same. */
    });
}

function drawSound(): void {
  const on = soundEnabled();
  const button = $('#soundBtn');
  button.setAttribute('aria-pressed', String(on));
  button.title = on ? 'Sound on' : 'Sound off';
  $('#soundWave').style.display = on ? '' : 'none';
  $<HTMLInputElement>('#stSound').checked = on;
}

function flipSound(): void {
  setSoundEnabled(!soundEnabled());
  store.set('sound', soundEnabled());
  unlockAudio();
  drawSound();
  if (soundEnabled()) plip();
}

export function wireSwitches(): void {
  dark = picked() ?? phoneIsDark.matches;
  setSoundEnabled(store.get('sound', true));
  drawTheme();
  drawSound();
  const themeButton = $('#themeBtn');
  themeButton.addEventListener('click', () => flipThemeFrom(themeButton));
  $('#stDark').addEventListener('change', () => flipThemeFrom(themeButton));
  $('#soundBtn').addEventListener('click', flipSound);
  $('#stSound').addEventListener('change', flipSound);
  phoneIsDark.addEventListener('change', () => {
    if (picked() !== null) return;
    dark = phoneIsDark.matches;
    drawTheme();
  });
  document.addEventListener('pointerdown', unlockAudio, { once: true });
}
