import { SPACE_PART_RE, SYNC_LIMITS, type SpaceAuth } from '@unstuck/shared';
import { requireDevice, vaultOf, type Ctx } from '../context';
import { getConfig } from '../flags';
import { BASE_HEADERS, HttpError, json, readJson } from '../http';
import { sha256Hex } from '../lib/encoding';
import { parseSyncBody } from '../sync';

/** Encrypted backup, shared by every phone that holds the same recovery code. */

function spaceAuth(body: unknown): SpaceAuth {
  const { space, key } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (typeof space !== 'string' || !SPACE_PART_RE.test(space) || typeof key !== 'string' || !SPACE_PART_RE.test(key))
    throw new HttpError('bad_request', 'A backup id and key are required.');
  return { space, key };
}

/** The server keeps only a hash of the space key, so a copy of its storage cannot be used to write. */
const keyHash = (key: string): Promise<string> => sha256Hex(`unstuck-space-key|${key}`);

const spaceOf = (c: Ctx, space: string) => c.env.SPACES.getByName(`space:${space}`);

const SYNC_ERRORS = {
  full: () => new HttpError('too_large', 'This backup is full.'),
  not_found: () => new HttpError('not_found', 'No backup matches this code. Check it and try again.'),
  forbidden: () => new HttpError('forbidden', 'This code does not open that backup.'),
};

/**
 * Push encrypted changes and pull everything newer than `since`.
 * Writing (and creating a backup) needs Pro on this device; reading does not,
 * so someone whose subscription ended can still restore what they backed up.
 */
export async function sync(c: Ctx): Promise<Response> {
  const { sub: deviceId } = await requireDevice(c);
  const { syncEnabled } = await getConfig(c.env, c.now);
  if (!syncEnabled) throw new HttpError('sync_disabled', 'Backup is switched off for a while. Everything is safe on your phone.', { retryAfter: 300 });

  const body = await readJson(c.req, SYNC_LIMITS.MAX_BODY_BYTES);
  const { space, key } = spaceAuth(body);
  const request = parseSyncBody(body, c.now);
  if (!request.ok) throw new HttpError('bad_request', request.message);
  const { create, since, changes } = request.value;
  if ((create || changes.length > 0) && !(await vaultOf(c.env, deviceId).isPro(c.now)))
    throw new HttpError('pro_required', 'Backup and sync are part of Lilypip Pro.');

  const result = await spaceOf(c, space).sync(await keyHash(key), create, since, JSON.stringify(changes), c.now);
  if (!result.ok) throw SYNC_ERRORS[result.code]();
  c.log.applied = result.applied;
  // The rows are JSON already, so they are placed in the answer as they are.
  return new Response(`{"seq":${result.seq},"more":${result.more},"rows":${result.rowsJson}}`, { headers: BASE_HEADERS });
}

/** Delete a whole backup, for every phone that uses it. Needs the key, not Pro. */
export async function deleteBackup(c: Ctx): Promise<Response> {
  await requireDevice(c);
  const { space, key } = spaceAuth(await readJson(c.req, 4 * 1024));
  const { ok } = await spaceOf(c, space).erase(await keyHash(key));
  if (!ok) throw SYNC_ERRORS.forbidden();
  return json({ ok: true });
}
