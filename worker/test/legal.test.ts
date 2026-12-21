import { describe, expect, it } from 'vitest';
import { call } from './helpers';

describe('privacy policy and terms', () => {
  for (const path of ['/privacy', '/terms']) {
    it(`serves ${path} as a locked-down HTML page`, async () => {
      const r = await call('GET', path);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(r.headers.get('content-security-policy')).not.toContain('script');
      expect(String(r.body)).toMatch(/^<!DOCTYPE html>/);
      expect(String(r.body)).not.toContain('<script');
    });
  }

  it('names the owner and contact from settings, escaped', async () => {
    const r = await call('GET', '/privacy', { env: { LEGAL_NAME: 'Pond & Co <Ltd>', CONTACT_EMAIL: 'help@unstuck.example' } });
    const html = String(r.body);
    expect(html).toContain('Pond &amp; Co &lt;Ltd&gt;');
    expect(html).toContain('<a href="mailto:help@unstuck.example">help@unstuck.example</a>');
  });

  it('falls back to neutral wording when the settings are empty or not an email', async () => {
    const r = await call('GET', '/terms', { env: { LEGAL_NAME: '', CONTACT_EMAIL: 'not an email"><script>' } });
    const html = String(r.body);
    expect(html).toContain('the developer of Unstuck');
    expect(html).not.toContain('mailto:');
    expect(html).not.toContain('<script>');
  });

  it('names every outside service the app uses', async () => {
    const html = String((await call('GET', '/privacy')).body);
    for (const name of ['Cloudflare', 'Anthropic', 'Amazon', 'RevenueCat', 'Apple', 'Google']) expect(html).toContain(name);
  });

  it('only answers GET', async () => {
    expect((await call('POST', '/privacy')).status).toBe(404);
  });
});
