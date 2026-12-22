import type { Env } from './env';
import { htmlResponse } from './legal';

/**
 * One link for everywhere: /get sends an iPhone to the App Store, an Android
 * phone to Google Play, and shows both on a computer. `?c=name` marks where a
 * link was posted; it goes only to the store's own campaign report and is
 * never stored here.
 */

const campaign = (url: URL): string => {
  const c = url.searchParams.get('c') ?? '';
  return /^[a-z0-9_-]{1,30}$/i.test(c) ? c : '';
};

export function storeLinks(env: Env, c: string): { ios: string | null; android: string } {
  const id = (env.APP_STORE_ID ?? '').trim();
  const play = new URL('https://play.google.com/store/apps/details');
  play.searchParams.set('id', env.ANDROID_PACKAGE);
  if (c) play.searchParams.set('referrer', `utm_source=${c}`);
  return { ios: /^\d{5,15}$/.test(id) ? `https://apps.apple.com/app/id${id}${c ? `?ct=${encodeURIComponent(c)}` : ''}` : null, android: play.href };
}

const go = (to: string): Response =>
  new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', vary: 'user-agent', 'referrer-policy': 'no-referrer' } });

export function getApp(req: Request, url: URL, env: Env): Response {
  const links = storeLinks(env, campaign(url));
  const ua = req.headers.get('user-agent') ?? '';
  if (/iPhone|iPad|iPod/.test(ua) && links.ios) return go(links.ios);
  if (/Android/.test(ua)) return go(links.android);
  const btn = (href: string, label: string): string => `<a class="b" href="${href.replace(/&/g, '&amp;')}">${label}</a>`;
  const res = htmlResponse(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Get Lilypip</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#2f45ff;color:#fff;font:18px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;text-align:center}
main{padding:2rem 1.25rem;max-width:30rem}
h1{font-size:3rem;line-height:1;margin:0 0 .75rem;letter-spacing:-.04em}
.b{display:block;margin:.75rem auto 0;padding:1rem 1.5rem;border-radius:99px;background:#ffd84d;color:#14110f;font-weight:800;text-decoration:none}
</style>
</head>
<body>
<main>
<h1>lilypip</h1>
<p>Big tasks, one tiny hop at a time. Open this page on your phone, or pick your store.</p>
${links.ios ? btn(links.ios, 'App Store for iPhone') : ''}
${btn(links.android, 'Google Play for Android')}
</main>
</body>
</html>`);
  res.headers.set('vary', 'user-agent');
  res.headers.set('cache-control', 'no-store');
  return res;
}
