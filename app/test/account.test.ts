import type { AccountResponse } from '@unstuck/shared';
import { describe, expect, it } from 'vitest';
import { Account, type AccountDeps } from '../src/account';
import { SyncCodeError } from '../src/sync';

class Canceled extends Error {}

function setup(opts: { backupOn?: boolean; synced?: string | null; joinFails?: unknown; provider?: 'apple' | 'google' | null } = {}) {
  const calls: string[] = [];
  let saved: AccountResponse | null = null;
  let synced: string | null = opts.synced ?? null;
  let backupOn = opts.backupOn ?? false;
  let cancel = false;
  const deps: AccountDeps = {
    provider: opts.provider === undefined ? 'apple' : opts.provider,
    api: {
      signInNonce: async () => ({ nonce: 'n-123' }),
      signIn: async (p, t, n) => {
        calls.push(`signIn:${p}:${t}:${n}`);
        return { signedIn: true, provider: p, since: 1 };
      },
      signOut: async () => void calls.push('signOut'),
      deleteAccount: async (code) => void calls.push(`delete:${code ?? ''}`),
      account: async () => ({ signedIn: false }),
    },
    nativeSignIn: async (p, n) => {
      if (cancel) throw new Canceled();
      return { idToken: `tok-${p}-${n}`, code: 'apple-code' };
    },
    synced: {
      get: async () => synced,
      set: async (c) => void (synced = c),
      remove: async () => void (synced = null),
    },
    backup: {
      get on() {
        return backupOn;
      },
      code: async () => (backupOn ? 'CODE-ON-THIS-PHONE' : null),
      join: async (c) => {
        if (opts.joinFails) throw opts.joinFails;
        calls.push(`join:${c}`);
        backupOn = true;
        return 3;
      },
    },
    load: () => saved,
    save: (a) => void (saved = a),
  };
  return { acc: new Account(deps), calls, synced: () => synced, cancelNext: () => (cancel = true) };
}

describe('optional sign-in', () => {
  it('passes the server nonce to Apple and the token to the server', async () => {
    const t = setup();
    await t.acc.signIn();
    expect(t.calls[0]).toBe('signIn:apple:tok-apple-n-123:n-123');
    expect(t.acc.signedIn).toBe(true);
  });

  it('with backup on, saves the recovery code to the keychain', async () => {
    const t = setup({ backupOn: true });
    const r = await t.acc.signIn();
    expect(t.synced()).toBe('CODE-ON-THIS-PHONE');
    expect(r).toEqual({ found: 'none' });
  });

  it('on a new phone, finds the saved code and restores the backup', async () => {
    const t = setup({ synced: 'SAVED-CODE' });
    const r = await t.acc.signIn();
    expect(t.calls).toContain('join:SAVED-CODE');
    expect(r).toEqual({ found: 'opened', tasks: 3 });
  });

  it('signs in even when the saved backup was deleted or its code is broken', async () => {
    for (const joinFails of [{ code: 'not_found' }, new SyncCodeError('no')]) {
      const t = setup({ synced: 'OLD-CODE', joinFails });
      expect(await t.acc.signIn()).toEqual({ found: 'gone' });
      expect(t.acc.signedIn).toBe(true);
    }
  });

  it('keeps the saved code, and can try again, when the backup is only out of reach', async () => {
    const offline = { kind: 'offline' };
    const opts = { synced: 'SAVED-CODE', joinFails: offline as unknown };
    const t = setup(opts);
    expect(await t.acc.signIn()).toEqual({ found: 'unreachable', error: offline });
    expect(t.acc.signedIn).toBe(true);
    expect(t.synced()).toBe('SAVED-CODE');
    opts.joinFails = undefined;
    expect(await t.acc.openSaved()).toEqual({ found: 'opened', tasks: 3 });
  });

  it('closing the Apple sheet changes nothing', async () => {
    const t = setup();
    t.cancelNext();
    await expect(t.acc.signIn()).rejects.toBeInstanceOf(Canceled);
    expect(t.acc.signedIn).toBe(false);
    expect(t.calls).toEqual([]);
  });

  it('signing out keeps the saved code; deleting the account removes it', async () => {
    const t = setup({ backupOn: true });
    await t.acc.signIn();
    await t.acc.signOut();
    expect(t.acc.signedIn).toBe(false);
    expect(t.synced()).toBe('CODE-ON-THIS-PHONE');
    await t.acc.signIn();
    await t.acc.deleteAccount();
    // Apple is asked again, and its one-time code goes to the server to revoke the sign-in.
    expect(t.calls).toContain('delete:apple-code');
    expect(t.synced()).toBeNull();
    expect(t.acc.signedIn).toBe(false);
  });

  it("closing Apple's sheet while deleting keeps the account", async () => {
    const t = setup({ backupOn: true });
    await t.acc.signIn();
    t.cancelNext();
    await expect(t.acc.deleteAccount()).rejects.toBeInstanceOf(Canceled);
    expect(t.acc.signedIn).toBe(true);
    expect(t.synced()).toBe('CODE-ON-THIS-PHONE');
    expect(t.calls.some((c) => c.startsWith('delete'))).toBe(false);
  });

  it('is not offered on the web', () => {
    expect(setup({ provider: null }).acc.available).toBe(false);
  });

  it('turning backup on later while signed in keeps the code', async () => {
    const t = setup();
    await t.acc.signIn();
    expect(t.synced()).toBeNull();
    // Backup is turned on: the fake's join flips it on.
    await (t.acc as unknown as { d: AccountDeps }).d.backup.join('X');
    await t.acc.keepCode();
    expect(t.synced()).toBe('CODE-ON-THIS-PHONE');
  });
});
