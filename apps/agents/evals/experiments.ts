// Langfuse experiments (V6): the same test set under several detection set-ups, compared
// side by side in Langfuse (dataset "audion-detection", one run per variant).
//   - transcription: Voxtral vs Groq (cached transcripts, no transcription cost)
//   - prompt: v1 vs v2 (explicit boundary rules)
//   - prompt language: English vs French instructions
//   - model: small (DETECTOR_MODEL) vs large (EXPERIMENT_LARGE_MODEL, default openai/gpt-5)
//
// Usage (from apps/agents): npm run experiments [-- only=voxtral,groq,prompt-v2,instructions-fr,large-model]
import { basename } from 'node:path';
import { mastra } from '../src/mastra/index';
import { loadTruths, runDetection, type Variant } from './lib/detection-run';
import { ensureDataset, langfuseEnabled, logRunItem } from './lib/langfuse-datasets';
import { saveResult } from './lib/results';
import { variants } from './lib/variants';

const DATASET = 'audion-detection';
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
const only = process.argv.find((a) => a.startsWith('only='))?.slice(5).split(',');

const plan: { run: string; description: string; transcripts: 'voxtral' | 'groq'; variant?: () => Variant }[] = [
  { run: 'voxtral', description: 'Baseline: Voxtral transcripts, prompt v1 (English), DETECTOR_MODEL', transcripts: 'voxtral', variant: variants.promptV1 },
  { run: 'groq', description: 'Groq Whisper transcripts, prompt v1, DETECTOR_MODEL', transcripts: 'groq', variant: variants.promptV1 },
  { run: 'prompt-v2', description: 'Voxtral, prompt v2 (boundary rules), DETECTOR_MODEL', transcripts: 'voxtral', variant: variants.promptV2 },
  { run: 'instructions-fr', description: 'Voxtral, prompt v1 translated to French, DETECTOR_MODEL', transcripts: 'voxtral', variant: variants.french },
  { run: 'large-model', description: `Voxtral, prompt v1, ${process.env.EXPERIMENT_LARGE_MODEL || 'openai/gpt-5'}`, transcripts: 'voxtral', variant: variants.large },
];

const truths = loadTruths();
const itemId = (audioFile: string) => `detection-${basename(audioFile).replace(/\.[^.]+$/, '')}`;
if (langfuseEnabled()) {
  await ensureDataset(
    DATASET,
    'Annotated test set (evals/dataset): one item per radio excerpt; expected output = annotated ads.',
    truths.map((t) => ({ id: itemId(t.audioFile), input: { audioFile: t.audioFile, station: t.station }, expectedOutput: t.ads })),
  );
}

const summary: Record<string, unknown>[] = [];
for (const p of plan.filter((p) => !only || only.includes(p.run))) {
  const variant = p.variant?.();
  console.log(`\n▶ ${p.run} — ${p.description}`);
  const r = await runDetection({ transcripts: p.transcripts, variant });
  const runName = `${p.run}-${stamp}`;
  for (const f of r.files) {
    const scores = {
      strict_precision: f.detected ? f.strict / f.detected : 0,
      strict_recall: f.annotated ? f.strict / f.annotated : 0,
      loose_recall: f.annotated ? f.loose / f.annotated : 0,
    };
    console.log(`  ${f.audioFile}: P ${(100 * scores.strict_precision).toFixed(0)} % R ${(100 * scores.strict_recall).toFixed(0)} %`);
    if (langfuseEnabled()) {
      await logRunItem({
        dataset: DATASET,
        runName,
        runDescription: p.description,
        itemId: itemId(f.audioFile),
        input: { audioFile: f.audioFile, transcripts: p.transcripts },
        output: { detected: f.detected, strict: f.strict, loose: f.loose, notes: f.notes },
        scores,
        metadata: { variant: p.run, model: variant?.model ?? process.env.DETECTOR_MODEL, tokens: f.tokens },
      });
    }
  }
  const row = { run: p.run, model: variant?.model ?? process.env.DETECTOR_MODEL, transcripts: p.transcripts, ...r.scores, tokens: r.tokens };
  summary.push(row);
  console.log(`  total: strict P ${(100 * r.scores.strict_precision).toFixed(0)} % R ${(100 * r.scores.strict_recall).toFixed(0)} %, loose R ${(100 * r.scores.loose_recall).toFixed(0)} %, ${r.tokens.input}+${r.tokens.output} tokens`);
}

console.log('\nrun               strict P  strict R  loose P  loose R');
for (const s of summary as { run: string; strict_precision: number; strict_recall: number; loose_precision: number; loose_recall: number }[]) {
  const f = (x: number) => `${(100 * x).toFixed(0)} %`.padStart(8);
  console.log(`${s.run.padEnd(16)}${f(s.strict_precision)}${f(s.strict_recall)}${f(s.loose_precision)}${f(s.loose_recall)}`);
}
saveResult('experiments', { runs: summary, dataset: DATASET, stamp });
if (langfuseEnabled()) console.log(`\nCompare the runs side by side in Langfuse: Datasets → ${DATASET}.`);
await mastra.shutdown();
