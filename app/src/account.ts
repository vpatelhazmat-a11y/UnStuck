import type { AccountResponse, SignInProvider } from '@unstuck/shared';
import { opensNothing } from './sync';

/**
 * Optional sign-in, and the backup key that follows it.
 *
 * Sign-in is never required. When someone signs in with Apple or Google and
 * backup is on, the recovery code is saved to their iCloud Keychain or Google
 * account. On a new phone, signing in finds that code and restores the
 * backup, with no code to type. The code never goes to Lilypip's server.
 *
 * There is room for one code, and it may be the only copy. So a code is never
 * replaced while it still opens a backup: the person is asked instead.
 *
 * Everything this needs comes in through `AccountDeps`, so tests can drive it
 * with fakes.
 */

export interface AccountDeps {
  provider: SignInProvider | null;
  api: {
    signInNonce(): Promise<{ nonce: string }>;
    signIn(provider: SignInProvider, idToken: string, nonce: string): Promise<AccountResponse>;
    signOut(): Promise<void>;
    deleteAccount(authorizationCode?: string): Promise<void>;
    account(): Promise<AccountResponse>;
  };
  /** Opens Apple's or Google's sheet. Throws SignInCanceled when the person closes it. */
  nativeSignIn(provider: SignInProvider, nonce: string): Promise<{ idToken: string; code?: string }>;
  /** The code in the keychain. `get` throws if the keychain can't be read, which is not the same as empty. */
  synced: { get(): Promise<string | null>; set(code: string): Promise<void>; remove(): Promise<void> };
  backup: { on: boolean; code(): Promise<string | null>; join(code: string): Promise<number> };
  load(): AccountResponse | null;
  save(a: AccountResponse | null): void;
}

/** What became of the backup whose code is saved in the keychain. */
export type SavedBackup =
  /** No code is saved, or it's the one this phone uses already. */
  | { found: 'none' }
  /** The keychain couldn't be read, so there may be one. */
  | { found: 'unknown' }
  /** It isn't the backup this phone has. Neither was changed. */
  | { found: 'another' }
  | { found: 'opened'; tasks: number }
  /** It was deleted, so its code opens nothing. */
  | { found: 'gone' }
  /** Not just now, for example without a connection. The code stays saved. */
  | { found: 'unreachable'; error: unknown };

/** Whether the keychain holds this phone's recovery code, another backup's, or neither. */
export type KeptCode = 'saved' | 'another' | 'unsaved';

export class Account {
  /** A saved code that turned out to open nothing, so another may take its place. */
  private dead: string | null = null;

  constructor(private readonly d: AccountDeps) {}

  get available(): boolean {
    return this.d.provider !== null;
  }

  get state(): AccountResponse {
    return this.d.load() ?? { signedIn: false };
  }

  get signedIn(): boolean {
    return this.state.signedIn;
  }

  /** Sign in, and open the backup saved by another phone if there is one. */
  async signIn(): Promise<SavedBackup> {
    const provider = this.d.provider;
    if (!provider) throw new Error('Sign-in is not available here.');
    const { nonce } = await this.d.api.signInNonce();
    const { idToken } = await this.d.nativeSignIn(provider, nonce);
    const account = await this.d.api.signIn(provider, idToken, nonce);
    this.d.save(account);
    if (!this.d.backup.on) return this.openSaved();
    return { found: (await this.keepCode()) === 'another' ? 'another' : 'none' };
  }

  /** Open the backup whose code is in the keychain. Its tasks and the ones on this phone end up together. */
  async openSaved(): Promise<SavedBackup> {
    let code: string | null;
    try {
      code = await this.savedCode();
    } catch {
      return { found: 'unknown' };
    }
    if (!code) return { found: 'none' };
    try {
      return { found: 'opened', tasks: await this.d.backup.join(code) };
    } catch (error) {
      if (!opensNothing(error)) return { found: 'unreachable', error };
      this.dead = code;
      return { found: 'gone' };
    }
  }

  /** Save this phone's recovery code to the keychain, unless the code of another backup is there. */
  async keepCode(): Promise<KeptCode> {
    const own = await this.d.backup.code();
    if (!this.signedIn || !own) return 'unsaved';
    try {
      const saved = await this.savedCode();
      if (saved && saved !== own) return 'another';
      if (!saved) await this.d.synced.set(own);
      return 'saved';
    } catch {
      return 'unsaved';
    }
  }

  /** True when the saved code opens a backup that isn't open on this phone, so losing the code could mean losing that backup. */
  async savedElsewhere(): Promise<boolean> {
    try {
      const saved = await this.savedCode();
      return saved !== null && saved !== (await this.d.backup.code());
    } catch {
      return false;
    }
  }

  /** The backup that `code` opens was deleted, so the code is no use any more. Another backup's code stays. */
  async forgetCode(code: string | null): Promise<void> {
    const saved = await this.d.synced.get().catch(() => null);
    if (saved && saved === code) await this.d.synced.remove();
  }

  private async savedCode(): Promise<string | null> {
    const code = await this.d.synced.get();
    return code === this.dead ? null : code;
  }

  /** Sign this phone out. The backup and the saved code stay, so signing in again picks up. */
  async signOut(): Promise<void> {
    await this.d.api.signOut();
    this.d.save(null);
  }

  /**
   * Delete the account for every phone, and the code saved in the keychain. Tasks and backup stay.
   * With Apple, the person confirms with Apple first, which gives a one-time code the server uses to
   * revoke the sign-in. Closing Apple's sheet throws SignInCanceled and deletes nothing.
   */
  async deleteAccount(): Promise<void> {
    let code: string | undefined;
    if (this.state.provider === 'apple' && this.d.provider === 'apple') {
      const { nonce } = await this.d.api.signInNonce();
      code = (await this.d.nativeSignIn('apple', nonce)).code;
    }
    await this.d.api.deleteAccount(code);
    await this.d.synced.remove();
    this.d.save(null);
  }

  /** Check with the server, for example after this phone was signed out elsewhere. Quietly keeps the old view when offline. */
  async refresh(): Promise<AccountResponse> {
    try {
      const a = await this.d.api.account();
      this.d.save(a.signedIn ? a : null);
      return a;
    } catch {
      return this.state;
    }
  }
}
