import type { MeResponse } from '@unstuck/shared';
import { signOut } from '../account';
import { authenticate, burstLimit, dailyLimits, requireDevice, vaultOf, type Ctx } from '../context';
import { HttpError, json } from '../http';
import { restLookup } from '../revenuecat';

/** This phone's allowance and Pro status, and deleting what we hold about it. */

async function meResponse(c: Ctx, deviceId: string): Promise<Response> {
  const limits = dailyLimits(c.env);
  const { pro, quota } = await vaultOf(c.env, deviceId).quota(limits.free, limits.pro, c.now);
  const body: MeResponse = { pro, quota };
  return json(body);
}

export async function me(c: Ctx): Promise<Response> {
  const { sub: deviceId } = await requireDevice(c);
  return meResponse(c, deviceId);
}

/**
 * Called by the app right after a purchase or restore, so Pro (and the higher
 * AI allowance) starts immediately instead of waiting for the webhook.
 * The answer comes from RevenueCat's servers, never from the app.
 */
export async function refreshPurchases(c: Ctx): Promise<Response> {
  const { sub: deviceId } = await authenticate(c);
  await burstLimit(c.env.API_RL, `rc:${deviceId}`, 'purchase checks');
  const lookup = restLookup(c.env);
  if (lookup) {
    let proUntil: number;
    try {
      proUntil = await lookup(deviceId);
    } catch {
      throw new HttpError('internal', 'Could not reach the purchase service. Pro will switch on shortly.');
    }
    await vaultOf(c.env, deviceId).applyEntitlement(proUntil, c.now);
  }
  return meResponse(c, deviceId);
}

export async function deleteMe(c: Ctx): Promise<Response> {
  const { sub: deviceId } = await requireDevice(c);
  await vaultOf(c.env, deviceId).wipe();
  await signOut(c.env, deviceId);
  return json({ ok: true });
}
