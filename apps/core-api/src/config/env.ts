// Environment validation: fail fast at startup with a clear message (specs/00-overview.md § 2).

const REQUIRED = [
  'DATABASE_URL',
  'RADIO_DIR',
  'UPLOADS_DIR',
  'AGENTS_URL',
] as const;

/** Required only by the selected transcription provider. */
const PROVIDER_VARS: Record<string, string[]> = {
  voxtral: ['MISTRAL_API_KEY', 'VOXTRAL_MODEL'],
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
