// Transcribes radio files with one provider and caches the result.
// Usage: node --env-file=../.env src/transcribe.ts <groq|voxtral> [--brands brands.txt] [--tag name] PATH...
//   PATH: file or directory relative to RADIO_DIR (directories are searched for .mp3).
// Output: transcripts/<provider>[-<tag>]/<relative path>.json (git-ignored). Existing outputs are skipped.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { requireEnv } from "./env.ts";
import { makeTranscriber } from "./transcribers.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { brands: { type: "string" }, tag: { type: "string" } },
});
const [provider, ...paths] = positionals;
if (!provider || paths.length === 0) {
  console.error("Usage: transcribe.ts <groq|voxtral> [--brands file] [--tag name] PATH...");
  process.exit(1);
}

const radioDir = requireEnv("RADIO_DIR");
const transcriber = makeTranscriber(provider);
const brands = values.brands
  ? readFileSync(values.brands, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
  : undefined;
const outRoot = join(import.meta.dirname, "..", "transcripts", values.tag ? `${provider}-${values.tag}` : provider);

function collect(p: string): string[] {
  const abs = join(radioDir, p);
  if (statSync(abs).isDirectory()) {
    return readdirSync(abs, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".mp3"))
      .sort()
      .map((f) => join(abs, f));
  }
  return [abs];
}

const files = paths.flatMap(collect);
let totalCost = 0;
let totalAudio = 0;
for (const abs of files) {
  const rel = relative(radioDir, abs);
  const out = join(outRoot, rel.replace(/\.mp3$/, ".json"));
  if (existsSync(out)) {
    console.log(`= ${rel} (cached)`);
    continue;
  }
  process.stdout.write(`… ${rel} `);
  try {
    const t = await transcriber.transcribe(abs, rel, { brands });
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(t, null, 2));
    totalCost += t.estimatedCostUsd;
    totalAudio += t.audioSeconds;
    console.log(`${t.audioSeconds.toFixed(0)}s audio, ${(t.elapsedMs / 1000).toFixed(1)}s, ${t.words.length} words, ~$${t.estimatedCostUsd.toFixed(4)}`);
  } catch (err) {
    console.log("FAILED");
    console.error(`  ${(err as Error).message}`);
  }
}
console.log(`Done: ${(totalAudio / 60).toFixed(1)} min transcribed, ~$${totalCost.toFixed(3)}`);
