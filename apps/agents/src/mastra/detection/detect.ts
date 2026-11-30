import { z } from 'zod';
import { adDetector, DETECTOR_MODEL } from '../agents/ad-detector';
import { detectorPrompt, parseTime, type PromptLine } from './prompt';

/** What the model returns (times as m:ss, as printed in the transcript). */
export const detectorOutputSchema = z.object({
  ads: z.array(
    z.object({
      start: z.string().describe('m:ss'),
      end: z.string().nullable().describe('m:ss, or null when the ad is still running'),
      confidence: z.number().min(0).max(1),
      cues: z.array(z.string()).max(3),
    }),
  ),
  settled: z.string().describe('m:ss'),
});

export const detectionWindowSchema = z.object({
  windowStartMs: z.number().int().nonnegative(),
  windowEndMs: z.number().int().nonnegative(),
  final: z.boolean(),
  lines: z.array(z.object({ startMs: z.number().int(), text: z.string() })),
});
export type DetectionWindow = z.infer<typeof detectionWindowSchema>;

export const detectionResultSchema = z.object({
  settledMs: z.number().int(),
  ads: z.array(
    z.object({
      startMs: z.number().int(),
      endMs: z.number().int().nullable(),
      confidence: z.number(),
      cues: z.array(z.string()),
    }),
  ),
  usage: z.object({ model: z.string(), inputTokens: z.number(), outputTokens: z.number() }),
  traceId: z.string().optional(),
});
export type DetectionResult = z.infer<typeof detectionResultSchema>;

/** Minimum distance kept between the settled point and the end of a non-final window. */
const SETTLE_MARGIN_MS = 20_000;

/**
 * One detector pass over a window. Model output is validated by the schema, then
 * converted to absolute ms and clamped to the window, so the caller never trusts raw output.
 */
export async function detectAds(
  w: DetectionWindow,
  trace?: { metadata?: Record<string, unknown>; tags?: string[] },
): Promise<DetectionResult> {
  const res = await adDetector.generate(detectorPrompt(w), {
    structuredOutput: { schema: detectorOutputSchema },
    tracingOptions: { metadata: trace?.metadata, tags: trace?.tags },
  });
  const out = res.object;
  if (!out) throw new Error('The detector returned no structured output');

  const clamp = (ms: number) => Math.min(Math.max(ms, w.windowStartMs), w.windowEndMs);
  const ads = out.ads.flatMap((a) => {
    const start = parseTime(a.start);
    if (start === null) return [];
    const startMs = clamp(start);
    const rawEnd = a.end === null ? null : parseTime(a.end);
    let endMs = rawEnd === null ? null : clamp(rawEnd);
    if (endMs === null && w.final) endMs = w.windowEndMs;
    if (endMs !== null && endMs <= startMs) return [];
    return [{ startMs, endMs, confidence: a.confidence, cues: a.cues }];
  });

  // The settled point never goes past an open ad, nor too close to the end of a live window.
  const openStarts = ads.filter((a) => a.endMs === null).map((a) => a.startMs);
  const settledMs = Math.min(
    clamp(parseTime(out.settled) ?? w.windowStartMs),
    w.final ? w.windowEndMs : Math.max(w.windowStartMs, w.windowEndMs - SETTLE_MARGIN_MS),
    ...openStarts,
  );

  return {
    settledMs,
    ads,
    usage: {
      model: DETECTOR_MODEL,
      inputTokens: res.usage?.inputTokens ?? 0,
      outputTokens: res.usage?.outputTokens ?? 0,
    },
    traceId: res.traceId,
  };
}

export type { PromptLine };
