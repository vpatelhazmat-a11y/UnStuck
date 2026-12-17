import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            ENVIRONMENT: 'test',
            AI_PROVIDER: 'mock',
            ATTESTATION_MODE: 'off',
            TOKEN_SECRET: 'test-secret-test-secret-test-secret-0123456789',
            REVENUECAT_WEBHOOK_AUTH: 'Bearer rc-test-auth',
            ALLOWED_ORIGINS: 'capacitor://localhost,http://localhost:5173',
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: { setupFiles: ['./test/setup.ts'] },
  };
});
