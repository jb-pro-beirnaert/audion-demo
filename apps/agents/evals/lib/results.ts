import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RESULTS = join(import.meta.dirname, '..', '..', '..', '..', 'evals', 'results');

/** Writes evals/results/<name>-latest.json (git-ignored), shown in "behind the scenes". */
export function saveResult(name: string, data: Record<string, unknown>) {
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(join(RESULTS, `${name}-latest.json`), JSON.stringify({ name, at: new Date().toISOString(), ...data }, null, 2));
}
