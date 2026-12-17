/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the Unstuck API, e.g. https://unstuck-api.example.workers.dev. Empty = on-device only. */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
