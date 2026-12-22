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

start().catch((e: unknown) => {
  // Last-resort guard: never leave a blank screen. The error's name is safe to log; its message may not be.
  // oxlint-disable-next-line no-console
  console.error('Lilypip failed to start', e instanceof Error ? e.name : e);
  document.body.insertAdjacentHTML(
    'afterbegin',
    '<p style="padding:24px;font:700 18px system-ui">Something went wrong starting Lilypip. Please close and reopen the app.</p>',
  );
});
