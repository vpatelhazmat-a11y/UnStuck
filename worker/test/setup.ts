import { applyD1Migrations, env } from 'cloudflare:test';
import { beforeEach } from 'vitest';
import { primaryBreaker } from '../src/ai/breaker';
import { resetBudgetCache } from '../src/budget';
import { resetFlagCache } from '../src/flags';

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

beforeEach(() => {
  primaryBreaker.reset();
  resetFlagCache();
  resetBudgetCache();
});
