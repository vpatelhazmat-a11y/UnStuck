import { describe, expect, it } from 'vitest';
import { call } from './helpers';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)';
const PIXEL = 'Mozilla/5.0 (Linux; Android 16; Pixel 10)';

describe('the get-the-app link', () => {
  it('sends an iPhone to the App Store and an Android phone to Google Play', async () => {
    const env = { APP_STORE_ID: '6700000001' };
    const i = await call('GET', '/get?c=tiktok', { env, headers: { 'user-agent': IPHONE } });
    expect(i.status).toBe(302);
    expect(i.headers.get('location')).toBe('https://apps.apple.com/app/id6700000001?ct=tiktok');
    const a = await call('GET', '/get?c=tiktok', { env, headers: { 'user-agent': PIXEL } });
    expect(a.headers.get('location')).toBe('https://play.google.com/store/apps/details?id=app.unstuck.tasks&referrer=utm_source%3Dtiktok');
  });

  it('shows both stores on a computer, and Google Play alone until the App Store id is set', async () => {
    const both = await call('GET', '/get', { env: { APP_STORE_ID: '6700000001' }, headers: { 'user-agent': 'Mozilla/5.0 (Macintosh)' } });
    expect(both.status).toBe(200);
    expect(String(both.body)).toContain('https://apps.apple.com/app/id6700000001');
    expect(both.headers.get('content-security-policy')).toContain("default-src 'none'");
    const one = await call('GET', '/get', { env: { APP_STORE_ID: '' }, headers: { 'user-agent': IPHONE } });
    expect(one.status).toBe(200);
    expect(String(one.body)).not.toContain('apps.apple.com');
    expect(String(one.body)).toContain('play.google.com');
  });

  it('ignores anything that is not a plain campaign name', async () => {
    const r = await call('GET', `/get?c=${encodeURIComponent('"><script>&x=1')}`, { headers: { 'user-agent': PIXEL } });
    expect(r.headers.get('location')).toBe('https://play.google.com/store/apps/details?id=app.unstuck.tasks');
  });
});
