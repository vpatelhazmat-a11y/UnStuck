import '@fontsource/gabarito/500.css';
import '@fontsource/gabarito/600.css';
import '@fontsource/gabarito/700.css';
import '@fontsource/gabarito/800.css';
import '@fontsource/gabarito/900.css';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/400-italic.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import './styles.css';
import { start } from './app';

// Empty when the build has no backend: the app then runs fully on-device.
const apiBase = (import.meta.env.VITE_API_URL ?? '').trim();

start(apiBase).catch((e: unknown) => {
  // Last-resort guard: never leave a blank screen.
  console.error('Unstuck failed to start', e instanceof Error ? e.name : e);
  document.body.insertAdjacentHTML(
    'afterbegin',
    '<p style="padding:24px;font:700 18px system-ui">Something went wrong starting Unstuck. Please close and reopen the app.</p>',
  );
});
