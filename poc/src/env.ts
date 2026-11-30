// Reads required environment variables (loaded from ../.env by `node --env-file`).
// Fails fast with a clear message when one is missing.
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing environment variable ${name} (add it to .env, see .env.example)`);
    process.exit(1);
  }
  return value;
}
