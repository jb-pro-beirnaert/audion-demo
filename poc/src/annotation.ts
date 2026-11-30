// Test-set annotation helpers (V0 task 4).
//   draft  — writes a pre-filled sheet per excerpt in annotation/ from the strong model's
//            detections, the classifier's music zones and the Voxtral transcript.
//   export — converts the corrected sheets into evals/dataset/<name>.json (spec format).
// Usage:
//   node --env-file=../.env src/annotation.ts draft excerpts/nrj_2026-11-30_15-12-30.mp3 ...
//   node src/annotation.ts export
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { requireEnv } from "./env.ts";
import { SECTORS, fmt, type DetectedAd } from "./detect.ts";
import type { Transcript } from "./transcribers.ts";

const POC = join(import.meta.dirname, "..");
const SHEETS = join(POC, "annotation");
const DATASET = join(POC, "..", "evals", "dataset");
const MIN_MUSIC_MS = 3000;

type ClassifierOutput = { segments: { label: string; startMs: number; endMs: number }[]; summary: { durationS: number } };

function draft(rel: string) {
  const json = rel.replace(/\.mp3$/, ".json");
  const model = requireEnv("LLM_MODEL_STRONG");
  const det = JSON.parse(readFileSync(join(POC, "output", "detections", model, "voxtral", json), "utf8")) as { ads: DetectedAd[] };
  const cls = JSON.parse(readFileSync(join(POC, "output", "classifier", json), "utf8")) as ClassifierOutput;
  const tr = JSON.parse(readFileSync(join(POC, "transcripts", "voxtral", json), "utf8")) as Transcript;
  const station = basename(rel).split("_")[0]!;
  const music = cls.segments.filter((s) => s.label === "music" && s.endMs - s.startMs >= MIN_MUSIC_MS);

  const md = `# Annotation — ${basename(rel)}

- Audio: \`RADIO_DIR/${rel}\` (${fmt(cls.summary.durationS * 1000)})
- Station: ${station}
- Status: draft  <!-- change to "done" once corrected by ear -->

## How to correct
1. Listen to the whole excerpt (1.25× is fine). **Correct by ear, not by reading the draft**: the draft comes from the LLM.
2. Ads: fix start/end to the second (\`m:ss\`, 2 s tolerance), fix the brand, delete false ads, add missing ones.
   - type: \`spot\` (recorded ad, including sponsorship billboards) or \`host_read\` (read or played by the host).
   - sector: one of ${SECTORS.map((s) => `\`${s}\``).join(", ")}.
   - Not an ad: the station promoting itself, its shows or contests without a third-party brand.
3. Music zones: songs and musical jingles with no voice. Fix or merge the zones below (zones shorter than 3 s are left out).
4. Add anything doubtful in the Note column, then set Status to \`done\`.

## Ads

| Start | End | Brand | Sector | Type | Note |
| --- | --- | --- | --- | --- | --- |
${det.ads.map((a) => `| ${fmt(a.startMs)} | ${fmt(a.endMs)} | ${a.brand} | ${a.sector} | ${a.type} | |`).join("\n")}

## Music zones

| Start | End |
| --- | --- |
${music.map((m) => `| ${fmt(m.startMs)} | ${fmt(m.endMs)} |`).join("\n")}

## Transcript (Voxtral, for reference only — may be wrong)

<details>
<summary>Show</summary>

${tr.segments.map((s) => `[${fmt(s.startMs)}] ${s.text}`).join("  \n")}

</details>
`;
  mkdirSync(SHEETS, { recursive: true });
  const out = join(SHEETS, basename(rel).replace(/\.mp3$/, ".md"));
  if (existsSync(out)) {
    console.log(`= ${out} exists, not overwritten`);
    return;
  }
  writeFileSync(out, md);
  console.log(`✔ ${out} (${det.ads.length} ads, ${music.length} music zones)`);
}

const toMs = (mss: string) => {
  const m = /^(\d+):(\d{2})$/.exec(mss.trim());
  if (!m) throw new Error(`bad time "${mss}" (expected m:ss)`);
  return (Number(m[1]) * 60 + Number(m[2])) * 1000;
};

function tableRows(md: string, heading: string): string[][] {
  const section = md.split(/^## /m).find((s) => s.startsWith(heading)) ?? "";
  return section
    .split("\n")
    .filter((l) => l.trim().startsWith("|"))
    .slice(2) // header + separator
    .map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()))
    .filter((cells) => cells.some((c) => c));
}

function exportSheet(file: string) {
  const md = readFileSync(join(SHEETS, file), "utf8");
  const audio = /Audio: `RADIO_DIR\/([^`]+)` \((\d+:\d{2})\)/.exec(md);
  if (!audio) throw new Error(`${file}: audio line not found`);
  if (!/Status: done/.test(md)) {
    console.log(`- ${file}: status is not "done", skipped`);
    return;
  }
  const ads = tableRows(md, "Ads").map(([start, end, brand, sector, type], i) => {
    if (!SECTORS.includes(sector as (typeof SECTORS)[number])) throw new Error(`${file} ad ${i + 1}: unknown sector "${sector}"`);
    if (type !== "spot" && type !== "host_read") throw new Error(`${file} ad ${i + 1}: type must be spot or host_read`);
    return { startMs: toMs(start!), endMs: toMs(end!), brand: brand!, sector, type };
  });
  const musicZones = tableRows(md, "Music zones").map(([start, end]) => ({ startMs: toMs(start!), endMs: toMs(end!) }));
  const rel = audio[1]!;
  const entry = { audioFile: rel, station: basename(rel).split("_")[0], durationMs: toMs(audio[2]!), ads, musicZones };
  mkdirSync(DATASET, { recursive: true });
  const out = join(DATASET, file.replace(/\.md$/, ".json"));
  writeFileSync(out, JSON.stringify(entry, null, 2) + "\n");
  console.log(`✔ ${out} (${ads.length} ads, ${musicZones.length} music zones)`);
}

// review — rewrites a draft sheet from the reference model's annotation and lists, at the top,
// only the points where the reference and the strong detector disagree (to check by ear).
type RefAd = { start: string; end: string; brand: string; sector: string; type: string; confidence: number };
const norm = (b: string) => b.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

function review(rel: string) {
  const json = rel.replace(/\.mp3$/, ".json");
  const refModel = requireEnv("ANNOTATION_REFERENCE_MODEL");
  const detModel = requireEnv("LLM_MODEL_STRONG");
  const ref = JSON.parse(readFileSync(join(POC, "output", "reference", refModel, json), "utf8")) as { ads: RefAd[]; notes: string };
  const det = JSON.parse(readFileSync(join(POC, "output", "detections", detModel, "voxtral", json), "utf8")) as { ads: DetectedAd[] };
  const cls = JSON.parse(readFileSync(join(POC, "output", "classifier", json), "utf8")) as ClassifierOutput;
  const tr = JSON.parse(readFileSync(join(POC, "transcripts", "voxtral", json), "utf8")) as Transcript;
  const refAds = ref.ads.map((a) => ({ ...a, startMs: toMs(a.start), endMs: toMs(a.end) }));

  const checks: string[] = [];
  const usedDet = new Set<number>();
  for (const r of refAds) {
    const i = det.ads.findIndex((d, k) => !usedDet.has(k) && overlap(r.startMs, r.endMs, d.startMs, d.endMs) >= 0.5 * Math.min(r.endMs - r.startMs, d.endMs - d.startMs));
    if (i < 0) {
      checks.push(`${r.start}–${r.end}: only the reference sees an ad (**${r.brand}**). Is it an ad?`);
      continue;
    }
    usedDet.add(i);
    const d = det.ads[i]!;
    const nb = norm(r.brand), nd = norm(d.brand);
    if (!(nb.includes(nd) || nd.includes(nb))) checks.push(`${r.start}–${r.end}: brand **${r.brand}** (reference) vs **${d.brand}** (${detModel}). Which one?`);
    if (Math.abs(r.startMs - d.startMs) > 2000) checks.push(`${r.brand}: start ${r.start} (reference) vs ${fmt(d.startMs)} (${detModel}).`);
    if (Math.abs(r.endMs - d.endMs) > 2000) checks.push(`${r.brand}: end ${r.end} (reference) vs ${fmt(d.endMs)} (${detModel}).`);
    if (r.type !== d.type) checks.push(`${r.start}–${r.end} ${r.brand}: type ${r.type} (reference) vs ${d.type} (${detModel}).`);
  }
  det.ads.forEach((d, k) => {
    if (!usedDet.has(k)) checks.push(`${fmt(d.startMs)}–${fmt(d.endMs)}: only ${detModel} sees an ad (**${d.brand}**). Is it an ad?`);
  });

  const out = join(SHEETS, basename(rel).replace(/\.mp3$/, ".md"));
  if (existsSync(out) && !/Status: draft/.test(readFileSync(out, "utf8"))) {
    console.log(`= ${out} is no longer a draft, not overwritten`);
    return;
  }
  const music = cls.segments.filter((s) => s.label === "music" && s.endMs - s.startMs >= MIN_MUSIC_MS);
  const md = `# Annotation — ${basename(rel)}

- Audio: \`RADIO_DIR/${rel}\` (${fmt(cls.summary.durationS * 1000)})
- Station: ${basename(rel).split("_")[0]}
- Source: reference annotation by ${refModel}, cross-checked with ${detModel}
- Status: draft  <!-- change to "done" once the points below are checked -->

## To check by ear (${checks.length})
Listen only to these points, fix the Ads table if needed, then tick the box.

${checks.length ? checks.map((c) => `- [ ] ${c}`).join("\n") : "Nothing: both models agree."}

Reference model's own doubts (no listening needed unless you disagree):
> ${ref.notes.replace(/\n/g, "\n> ") || "none"}

## Ads

| Start | End | Brand | Sector | Type | Note |
| --- | --- | --- | --- | --- | --- |
${refAds.map((a) => `| ${a.start} | ${a.end} | ${a.brand} | ${a.sector} | ${a.type} | |`).join("\n")}

## Music zones

| Start | End |
| --- | --- |
${music.map((m) => `| ${fmt(m.startMs)} | ${fmt(m.endMs)} |`).join("\n")}

## Transcript (Voxtral, for reference only — may be wrong)

<details>
<summary>Show</summary>

${tr.segments.map((s) => `[${fmt(s.startMs)}] ${s.text}`).join("  \n")}

</details>
`;
  writeFileSync(out, md);
  console.log(`✔ ${out}: ${refAds.length} ads, ${checks.length} points to check`);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "draft" && args.length) args.forEach(draft);
else if (cmd === "review" && args.length) args.forEach(review);
else if (cmd === "export") readdirSync(SHEETS).filter((f) => f.endsWith(".md")).sort().forEach(exportSheet);
else {
  console.error("Usage: annotation.ts draft <excerpt.mp3 relative to RADIO_DIR>... | annotation.ts export");
  process.exit(1);
}
