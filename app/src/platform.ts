import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

/** Native touches when running as an app; quiet no-ops in a browser. */

export const isNative = Capacitor.isNativePlatform();
export const platform = Capacitor.getPlatform() as 'ios' | 'android' | 'web';

export type Buzz = 'tap' | 'tick' | 'success' | 'alarm';

export function buzz(kind: Buzz): void {
  if (isNative) {
    const p =
      kind === 'success'
        ? Haptics.notification({ type: NotificationType.Success })
        : kind === 'alarm'
          ? Haptics.notification({ type: NotificationType.Warning })
          : Haptics.impact({ style: kind === 'tick' ? ImpactStyle.Medium : ImpactStyle.Light });
    p.catch(() => {});
    return;
  }
  try {
    const pattern = { tap: 8, tick: 12, success: [20, 60, 30], alarm: [30, 80, 30] }[kind];
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported */
  }
}

export function setStatusBar(dark: boolean): void {
  if (!isNative) return;
  StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => {});
  if (platform === 'android') StatusBar.setBackgroundColor({ color: dark ? '#0f1115' : '#f3efe7' }).catch(() => {});
}

export function hideNativeSplash(): void {
  if (isNative) SplashScreen.hide({ fadeOutDuration: 200 }).catch(() => {});
}

/** Run when the app goes to the background or comes back. */
export function onAppState(fn: (active: boolean) => void): void {
  let active = true;
  // Phones report each change twice, once from the system and once from the page.
  const report = (now: boolean): void => {
    if (now === active) return;
    active = now;
    fn(now);
  };
  if (isNative) App.addListener('appStateChange', ({ isActive }) => report(isActive)).catch(() => {});
  document.addEventListener('visibilitychange', () => report(document.visibilityState === 'visible'));
}

/** Android back button: give the app a chance to close a sheet first. */
export function onBackButton(handler: () => boolean): void {
  if (platform !== 'android') return;
  App.addListener('backButton', ({ canGoBack }) => {
    if (handler()) return;
    if (canGoBack) window.history.back();
    else App.minimizeApp().catch(() => {});
  }).catch(() => {});
}

/**
 * Links that open the app: unstuck://task/<id>, unstuck://timer and
 * unstuck://add, from widgets, the Lock Screen timer and notifications.
 */
export function onOpenUrl(fn: (url: URL) => void): void {
  if (!isNative) return;
  const handle = (raw: string | undefined): void => {
    if (!raw) return;
    try {
      const u = new URL(raw);
      if (u.protocol === 'unstuck:') fn(u);
    } catch {
      /* not a link we understand */
    }
  };
  App.addListener('appUrlOpen', ({ url }) => handle(url)).catch(() => {});
  App.getLaunchUrl()
    .then((r) => handle(r?.url))
    .catch(() => {});
}
