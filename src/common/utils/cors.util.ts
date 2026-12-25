export const DEFAULT_DEV_CORS_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

export function parseCorsOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

export function createCorsOptions(
  env: NodeJS.ProcessEnv = process.env,
): { origin: string[] | false; credentials: true } {
  const configured = parseCorsOrigins(env.CORS_ORIGINS);
  if (configured.length > 0) {
    return { origin: configured, credentials: true };
  }

  // Production must not invent browser origins. An unset CORS_ORIGINS denies
  // cross-origin browser access instead of reflecting every origin.
  if (env.NODE_ENV === 'production') {
    return { origin: false, credentials: true };
  }

  return { origin: DEFAULT_DEV_CORS_ORIGINS, credentials: true };
}
