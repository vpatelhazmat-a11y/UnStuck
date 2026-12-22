import type { Secrets } from '../src/secrets';

/** Secrets kept in memory, so tests can look inside. */
export function memorySecrets(): Secrets & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (n) => data.get(n) ?? null,
    set: async (n, v) => void data.set(n, v),
    remove: async (n) => void data.delete(n),
  };
}
