// Same-origin paths: Angular proxies /api locally; production needs a reverse proxy.
export const API_CONFIG = {
  transcribe: '/api/transcribe',
  ask: '/api/ask',
  extract: '/api/extract',
} as const;
