// Scores ad detections against the annotated test set (V0 task 5), and compares the
// transcription variants (V0 task 3). Writes output/eval-report.md and prints it.
// Usage: node --env-file=../.env src/evaluate.ts
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DetectedAd } from "./detect.ts";
import type { Transcript } from "./transcribers.ts";

const POC = join(import.meta.dirname, "..");
const DATASET = join(POC, "..", "evals", "dataset");
const TOL_MS = 2000;
const VARIANTS = ["voxtral", "voxtral-brands", "groq"];

// $ per 1M tokens (input, output). Third-party price listings, Nov 2026 — estimates, to confirm on openai.com/api/pricing.
const PRICES: Record<string, [number, number]> = { "gpt-5-nano": [0.05, 0.4], "gpt-6-luna": [0.1, 0.5] };

type Truth = { audioFile: string; station: string; durationMs: number; ads: { startMs: number; endMs: number; brand: string; sector: string; type: string }[]; musicZones: { startMs: number; endMs: number }[] };
type Detection = { ads: DetectedAd[]; usage: { prompt_tokens: number; completion_tokens: number }; elapsedMs: number };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const sameBrand = (a: string, b: string) => {
  const x = norm(a.replace(/\(.*\)/, "")), y = norm(b.replace(/\(.*\)/, ""));
  return x.length > 0 && y.length > 0 && (x.includes(y) || y.includes(x));
};
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(0)} %` : "–");

const truths = readdirSync(DATASET).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(DATASET, f), "utf8")) as Truth);
const models = Object.keys(PRICES);
const lines: string[] = [`# V0 evaluation report`, ``, `Test set: ${truths.length} excerpts, ${truths.reduce((n, t) => n + t.ads.length, 0)} ads, ${(truths.reduce((n, t) => n + t.durationMs, 0) / 60000).toFixed(1)} min. Tolerance ${TOL_MS / 1000} s.`, ``];

// ---- Detection ------------------------------------------------------------------------
lines.push(`## Detection`, ``,
  `- **Strict**: start and end both within ${TOL_MS / 1000} s of the annotation (the spec's criterion).`,
  `- **Loose**: the detection overlaps at least half of the annotated ad (the ad is found, boundaries may be off).`,
  `- Brand / type / sector: accuracy over loose matches.`, ``,
  `| Model | Transcript | Strict P | Strict R | Loose P | Loose R | Brand | Type | Sector | Tokens in+out | Est. cost / h of audio |`,
  `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
const errors: string[] = [];
for (const model of models) {
  for (const variant of VARIANTS) {
    let truthN = 0, detN = 0, strictTp = 0, looseTp = 0, brandOk = 0, typeOk = 0, sectorOk = 0, tin = 0, tout = 0, audioMs = 0, missing = false;
    for (const t of truths) {
      const f = join(POC, "output", "detections", model, variant, t.audioFile.replace(/\.mp3$/, ".json"));
      if (!existsSync(f)) { missing = true; continue; }
      const d = JSON.parse(readFileSync(f, "utf8")) as Detection;
      truthN += t.ads.length; detN += d.ads.length; audioMs += t.durationMs;
      tin += d.usage.prompt_tokens; tout += d.usage.completion_tokens;
      const used = new Set<number>();
      for (const a of t.ads) {
        // best overlapping unused detection
        let best = -1, bestOv = 0;
        d.ads.forEach((x, i) => {
          const ov = overlap(a.startMs, a.endMs, x.startMs, x.endMs);
          if (!used.has(i) && ov > bestOv) { best = i; bestOv = ov; }
        });
        const x = best >= 0 ? d.ads[best]! : undefined;
        if (!x || bestOv < 0.5 * (a.endMs - a.startMs)) {
          if (model === "gpt-6-luna" && variant === "voxtral") errors.push(`${t.station}: missed ${a.brand} (${Math.round(a.startMs / 1000)} s)`);
          continue;
        }
        used.add(best);
        looseTp++;
        if (Math.abs(x.startMs - a.startMs) <= TOL_MS && Math.abs(x.endMs - a.endMs) <= TOL_MS) strictTp++;
        if (sameBrand(x.brand, a.brand)) brandOk++;
        else if (model === "gpt-6-luna" && variant === "voxtral") errors.push(`${t.station}: brand "${x.brand}" instead of "${a.brand}"`);
        if (x.type === a.type) typeOk++;
        if (x.sector === a.sector) sectorOk++;
      }
      if (model === "gpt-6-luna" && variant === "voxtral") d.ads.forEach((x, i) => { if (!used.has(i)) errors.push(`${t.station}: false ad ${x.brand} (${Math.round(x.startMs / 1000)} s)`); });
    }
    if (missing && detN === 0) { lines.push(`| ${model} | ${variant} | not run |||||||||`); continue; }
    const [pin, pout] = PRICES[model]!;
    const costPerHour = ((tin * pin + tout * pout) / 1e6) * (3_600_000 / audioMs);
    lines.push(`| ${model} | ${variant} | ${pct(strictTp, detN)} | ${pct(strictTp, truthN)} | ${pct(looseTp, detN)} | ${pct(looseTp, truthN)} | ${pct(brandOk, looseTp)} | ${pct(typeOk, looseTp)} | ${pct(sectorOk, looseTp)} | ${tin}+${tout} | $${costPerHour.toFixed(3)} |`);
  }
}
lines.push(``, `Errors of gpt-6-luna on Voxtral transcripts:`, ``, ...(errors.length ? errors.map((e) => `- ${e}`) : ["- none"]), ``);

// ---- Transcription --------------------------------------------------------------------
lines.push(`## Transcription`, ``,
  `- **Brands heard**: share of annotated brands found in the excerpt transcript text.`,
  `- **Words in music**: words whose middle falls in an annotated music zone (lyrics or hallucinated text: wasted tokens, noise for the detector).`,
  `- **Implausible word timings**: words lasting more than 2 s (sign of unreliable word-level timestamps).`, ``,
  `| Transcript | Brands heard | Words in music | Implausible word timings | Speed (× real time) | Est. cost / h |`,
  `| --- | --- | --- | --- | --- | --- |`);
for (const variant of VARIANTS) {
  let brands = 0, brandsFound = 0, words = 0, wordsInMusic = 0, longWords = 0, audioS = 0, elapsedMs = 0, cost = 0;
  for (const t of truths) {
    const f = join(POC, "transcripts", variant, t.audioFile.replace(/\.mp3$/, ".json"));
    if (!existsSync(f)) continue;
    const tr = JSON.parse(readFileSync(f, "utf8")) as Transcript;
    const text = norm(tr.text);
    const uniq = [...new Set(t.ads.map((a) => a.brand.replace(/\s*\(.*\)$/, "").split(" – ")[0]!))];
    brands += uniq.length;
    brandsFound += uniq.filter((b) => text.includes(norm(b))).length;
    words += tr.words.length;
    wordsInMusic += tr.words.filter((w) => t.musicZones.some((m) => (w.startMs + w.endMs) / 2 >= m.startMs && (w.startMs + w.endMs) / 2 < m.endMs)).length;
    longWords += tr.words.filter((w) => w.endMs - w.startMs > 2000).length;
    audioS += tr.audioSeconds; elapsedMs += tr.elapsedMs; cost += tr.estimatedCostUsd;
  }
  lines.push(`| ${variant} | ${pct(brandsFound, brands)} | ${wordsInMusic} / ${words} | ${longWords} | ${(audioS / (elapsedMs / 1000)).toFixed(0)}× | $${((cost * 3600) / audioS).toFixed(3)} |`);
}

const report = lines.join("\n") + "\n";
writeFileSync(join(POC, "output", "eval-report.md"), report);
console.log(report);
