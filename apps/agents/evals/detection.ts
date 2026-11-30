// Detection eval: replays the annotated test set (evals/dataset/) with cached Voxtral
// transcripts, exactly as core-api runs detection, prints precision and recall, sends them to
// Langfuse and writes evals/results/detection-latest.json (read by "behind the scenes").
//
// Usage (from apps/agents): npm run eval:detection
// Transcripts: evals/cache/transcripts/voxtral/<excerpt>.json (git-ignored; V0 format).
import { mastra } from '../src/mastra/index';
import { runDetection, TOL_MS } from './lib/detection-run';
import { sendToLangfuse } from './lib/langfuse';
import { saveResult } from './lib/results';

const r = await runDetection({ transcripts: 'voxtral', log: true });
console.log(`\nDetector ${process.env.DETECTOR_MODEL} — ${r.ads} ads, ${r.audioMinutes.toFixed(1)} min, tolerance ${TOL_MS / 1000} s`);
for (const [k, v] of Object.entries(r.scores)) console.log(`  ${k.padEnd(17)} ${(100 * v).toFixed(0)} %`);
console.log(`  tokens            ${r.tokens.input} in + ${r.tokens.output} out`);
const traceId = await sendToLangfuse('eval-detection', { model: process.env.DETECTOR_MODEL, ads: r.ads, audioMinutes: r.audioMinutes, inputTokens: r.tokens.input, outputTokens: r.tokens.output }, r.scores);
saveResult('detection', { model: process.env.DETECTOR_MODEL, ads: r.ads, audioMinutes: r.audioMinutes, scores: r.scores, tokens: r.tokens, traceId });
await mastra.shutdown();
