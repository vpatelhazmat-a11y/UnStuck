import { platform } from './platform';

/** Addresses outside the app: the legal pages, the store, and pages on our own server. */

export const storeName = (): string => (platform === 'android' ? 'Google Play' : 'App Store');

/** The terms and privacy pages: our own addresses if set, otherwise the pages the server hosts. */
export function legalUrl(which: 'privacy' | 'terms'): string | undefined {
  const own = (which === 'privacy' ? import.meta.env.VITE_PRIVACY_URL : import.meta.env.VITE_TERMS_URL)?.trim();
  return own || serverPage(which);
}

/** A public page on our server, if this build has one. */
export function serverPage(path: string): string | undefined {
  const base = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');
  return base ? `${base}/${path}` : undefined;
}

/** The app's own page in this phone's store. On iPhone it needs the App Store id, set at build time. */
export function storePage(): string | undefined {
  if (platform === 'android') return 'https://play.google.com/store/apps/details?id=app.unstuck.tasks';
  const id = (import.meta.env.VITE_APP_STORE_ID ?? '').trim();
  return platform === 'ios' && /^\d+$/.test(id) ? `https://apps.apple.com/app/id${id}?action=write-review` : undefined;
}
