import { validateCounts } from '@unstuck/shared';
import { attestationMode } from '../attest';
import { requireDevice, type Ctx } from '../context';
import { addCounts } from '../counts';
import { getConfig } from '../flags';
import { HttpError, json, readJson } from '../http';

/** Is the server set up, which features are on, and the anonymous daily totals. */

export function health(c: Ctx): Response {
  const { env } = c;
  const provider = env.AI_PROVIDER === 'mock' ? 'mock' : env.ANTHROPIC_API_KEY ? 'anthropic' : 'not-configured';
  return json({
    ok: true,
    environment: env.ENVIRONMENT,
    ai: { provider, fallback: Boolean(env.AWS_ACCESS_KEY_ID && env.BEDROCK_REGION) },
    // Which pieces are configured (never the values), so a deploy can be checked at a glance.
    ready: {
      tokenSecret: Boolean(env.TOKEN_SECRET && env.TOKEN_SECRET.length >= 32),
      ai: provider !== 'not-configured',
      purchasesWebhook: Boolean(env.REVENUECAT_WEBHOOK_AUTH),
      purchasesLookup: Boolean(env.REVENUECAT_API_KEY),
      devices: attestationMode(env),
      iosChecks: Boolean(env.APPLE_TEAM_ID && env.IOS_BUNDLE_ID),
      androidChecks: Boolean(env.ANDROID_PACKAGE && env.GOOGLE_SERVICE_ACCOUNT_JSON),
    },
    time: c.now,
  });
}

export async function config(c: Ctx): Promise<Response> {
  return json(await getConfig(c.env, c.now));
}

/** Off until switched on in D1. The token only shows the report comes from the real app; whose it is isn't stored. */
export async function counts(c: Ctx): Promise<Response> {
  const { plat: platform } = await requireDevice(c);
  const body = await readJson(c.req, 4 * 1024);
  if (!(await getConfig(c.env, c.now)).countsEnabled) return json({ ok: false });
  const report = validateCounts(body, c.now);
  if (!report.ok) throw new HttpError('bad_request', report.message);
  // The request log would otherwise tie "this phone reported today" to a device prefix.
  delete c.log.dev;
  await addCounts(c.env, platform, report.value);
  return json({ ok: true });
}
