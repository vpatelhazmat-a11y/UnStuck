import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin';

/**
 * Small secrets that must not sit in ordinary app storage: the backup
 * secret. On iPhone this is the Keychain (readable after first unlock,
 * carried over by encrypted iPhone backups); on Android, storage encrypted
 * with a Keystore key. In a browser build it falls back to localStorage,
 * which is only used for development.
 */

const PREFIX = 'unstuck.secret.';

export interface Secrets {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
}

export const secrets: Secrets = {
  async get(name) {
    try {
      const { value } = await SecureStoragePlugin.get({ key: PREFIX + name });
      return value || null;
    } catch {
      return null; // missing
    }
  },
  async set(name, value) {
    await SecureStoragePlugin.set({ key: PREFIX + name, value });
  },
  async remove(name) {
    try {
      await SecureStoragePlugin.remove({ key: PREFIX + name });
    } catch {
      /* already gone */
    }
  },
};

/** For tests. */
export function memorySecrets(): Secrets & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (n) => data.get(n) ?? null,
    set: async (n, v) => void data.set(n, v),
    remove: async (n) => void data.delete(n),
  };
}
