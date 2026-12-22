import type { AccountResponse } from '@unstuck/shared';
import { describe, expect, it } from 'vitest';
import { Account, type AccountDeps } from '../src/account';
import { SyncCodeError } from '../src/sync';

class Canceled extends Error {}

function setup(opts: { backupOn?: boolean; synced?: string | null; unreadable?: boolean; joinFails?: unknown; provider?: 'apple' | 'google' | null } = {}) {
  const calls: string[] = [];
  let saved: AccountResponse | null = null;
  let synced: string | null = opts.synced ?? null;
  let own = opts.backupOn ? 'CODE-ON-THIS-PHONE' : null;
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
      get: async () => {
        if (opts.unreadable) throw new Error('keychain');
        return synced;
      },
      set: async (c) => void (synced = c),
      remove: async () => void (synced = null),
    },
    backup: {
      get on() {
        return own !== null;
      },
      code: async () => own,
      join: async (c) => {
        if (opts.joinFails) throw opts.joinFails;
        calls.push(`join:${c}`);
        own = c;
        return 3;
      },
    },
    load: () => saved,
    save: (a) => void (saved = a),
  };
  return { acc: new Account(deps), calls, own: () => own, turnOn: (code: string) => (own = code), synced: () => synced, cancelNext: () => (cancel = true) };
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
    t.turnOn('NEW-CODE');
    expect(await t.acc.keepCode()).toBe('saved');
    expect(t.synced()).toBe('NEW-CODE');
  });
});

describe('a phone with its own backup, and another one saved', () => {
  it('changes neither when signing in, and says there are two', async () => {
    const t = setup({ backupOn: true, synced: 'OTHER-CODE' });
    expect(await t.acc.signIn()).toEqual({ found: 'another' });
    expect(t.synced()).toBe('OTHER-CODE');
    expect(t.own()).toBe('CODE-ON-THIS-PHONE');
    expect(await t.acc.keepCode()).toBe('another');
    expect(t.synced()).toBe('OTHER-CODE');
  });

  it('has nothing to ask when both are the same backup', async () => {
    const t = setup({ backupOn: true, synced: 'CODE-ON-THIS-PHONE' });
    expect(await t.acc.signIn()).toEqual({ found: 'none' });
    expect(await t.acc.keepCode()).toBe('saved');
  });

  it('put together, both use the saved code', async () => {
    const t = setup({ backupOn: true, synced: 'OTHER-CODE' });
    await t.acc.signIn();
    expect(await t.acc.openSaved()).toEqual({ found: 'opened', tasks: 3 });
    expect(t.own()).toBe('OTHER-CODE');
    expect(await t.acc.keepCode()).toBe('saved');
  });

  it('keeps both codes when the saved backup is out of reach', async () => {
    const t = setup({ backupOn: true, synced: 'OTHER-CODE', joinFails: { kind: 'offline' } });
    await t.acc.signIn();
    expect(await t.acc.openSaved()).toMatchObject({ found: 'unreachable' });
    expect(await t.acc.keepCode()).toBe('another');
    expect(t.synced()).toBe('OTHER-CODE');
  });

  it('takes the place of a saved code only once that code opens nothing', async () => {
    const t = setup({ backupOn: true, synced: 'OTHER-CODE', joinFails: { code: 'not_found' } });
    await t.acc.signIn();
    expect(t.synced()).toBe('OTHER-CODE');
    expect(await t.acc.openSaved()).toEqual({ found: 'gone' });
    expect(await t.acc.keepCode()).toBe('saved');
    expect(t.synced()).toBe('CODE-ON-THIS-PHONE');
  });

  it('never saves over a keychain it can’t read', async () => {
    const opts = { backupOn: true, synced: 'OTHER-CODE', unreadable: true };
    const t = setup(opts);
    expect(await t.acc.signIn()).toEqual({ found: 'none' });
    expect(await t.acc.keepCode()).toBe('unsaved');
    expect(await t.acc.openSaved()).toEqual({ found: 'unknown' });
    expect(t.synced()).toBe('OTHER-CODE');
    opts.unreadable = false;
    expect(await t.acc.keepCode()).toBe('another');
  });

  it('forgets the code of a deleted backup, not of the other one', async () => {
    const t = setup({ backupOn: true, synced: 'OTHER-CODE' });
    await t.acc.forgetCode('CODE-ON-THIS-PHONE');
    expect(t.synced()).toBe('OTHER-CODE');
    await t.acc.forgetCode('OTHER-CODE');
    expect(t.synced()).toBeNull();
  });

  it('knows when removing the saved code could lose a backup', async () => {
    expect(await setup({ backupOn: true, synced: 'OTHER-CODE' }).acc.savedElsewhere()).toBe(true);
    expect(await setup({ synced: 'OTHER-CODE' }).acc.savedElsewhere()).toBe(true);
    expect(await setup({ backupOn: true, synced: 'CODE-ON-THIS-PHONE' }).acc.savedElsewhere()).toBe(false);
    expect(await setup({ backupOn: true }).acc.savedElsewhere()).toBe(false);
  });
});
