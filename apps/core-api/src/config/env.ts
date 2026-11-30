// Environment validation: fail fast at startup with a clear message (specs/00-overview.md § 2).
// Shared by the API (main.ts) and the BullMQ worker (worker.ts).

const REQUIRED = [
  'DATABASE_URL',
  'AGENTS_URL',
  'REDIS_URL',
  'INGEST_URL',
  'S3_ENDPOINT',
  'S3_PUBLIC_ENDPOINT',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'READ_API_TOKEN',
] as const;

/** Required only by the selected transcription provider. */
const PROVIDER_VARS: Record<string, string[]> = {
  voxtral: ['MISTRAL_API_KEY', 'VOXTRAL_MODEL'],
  groq: ['GROQ_API_KEY', 'GROQ_TRANSCRIPTION_MODEL'],
};

export function validateEnv(env: Record<string, unknown>) {
  const provider = String(env.TRANSCRIPTION_PROVIDER ?? 'voxtral');
  const providerVars = PROVIDER_VARS[provider];
  if (!providerVars) {
    throw new Error(
      `TRANSCRIPTION_PROVIDER="${provider}" is not supported (expected: ${Object.keys(PROVIDER_VARS).join(', ')})`,
    );
  }
  const missing = [...REQUIRED, ...providerVars].filter(
    (k) => typeof env[k] !== 'string' || env[k] === '',
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing environment variables: ${missing.join(', ')} — add them to the root .env (see .env.example)`,
    );
  }
  return { ...env, TRANSCRIPTION_PROVIDER: provider };
}

/** host/port/password of REDIS_URL, in the shape BullMQ and ioredis expect. */
export function redisConnection(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    password: u.password || undefined,
    // Required by BullMQ workers (blocking commands).
    maxRetriesPerRequest: null,
  };
}
