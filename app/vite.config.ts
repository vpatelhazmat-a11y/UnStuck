import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * A strict Content-Security-Policy for the shipped app: only our own scripts,
 * no remote code, and network access only to the Lilypip API.
 * Inline styles are allowed because the UI sets style attributes on SVG.
 */
function csp(apiUrl: string, dev: boolean): Plugin {
  let api = '';
  try {
    api = apiUrl ? new URL(apiUrl).origin : '';
  } catch {
    throw new Error(`VITE_API_URL is not a valid URL: ${apiUrl}`);
  }
  const connect = ["'self'", api, dev ? 'ws: http://localhost:*' : ''].filter(Boolean).join(' ');
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'unstuck-csp',
    transformIndexHtml: (html) => html.replace('%UNSTUCK_CSP%', policy),
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  if (command === 'build' && mode === 'production' && (env.VITE_FAKE_STORE ?? process.env.VITE_FAKE_STORE) === '1') {
    throw new Error('VITE_FAKE_STORE=1 is for development and tests only. Unset it for store builds (or build with --mode test).');
  }
  return {
    plugins: [csp(env.VITE_API_URL ?? '', command === 'serve')],
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
    build: {
      target: ['es2022', 'safari16', 'chrome110'],
      sourcemap: false,
      assetsInlineLimit: 0,
    },
    test: { environment: 'node', include: ['test/**/*.test.ts'] },
  };
});
