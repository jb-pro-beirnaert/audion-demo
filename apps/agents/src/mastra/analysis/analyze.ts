import { z } from 'zod';
import { adAnalyst, ANALYST_MODEL } from '../agents/ad-analyst';
import { analystPrompt, SECTORS } from './prompt';

/** Validated structured output of the analyst (free text in French, fixed values in English). */
export const analysisSchema = z.object({
  brand: z.string().min(1),
  knownBrand: z.string().nullable(),
  advertiser: z.string().min(1),
  sector: z.enum(SECTORS),
  type: z.enum(['spot', 'host_read']),
  message: z.string(),
  offer: z.string().nullable(),
  target: z.string(),
  callToAction: z.string().nullable(),
  legalMentions: z.boolean(),
});
export type Analysis = z.infer<typeof analysisSchema>;

export const analysisInputSchema = z.object({
  adId: z.string(),
  sessionId: z.string(),
  station: z.string(),
  airedAt: z.string().nullable(),
  durationS: z.number(),
  transcript: z.string(),
  knownBrands: z.array(z.object({ name: z.string(), sector: z.string() })),
});
export type AnalysisInput = z.infer<typeof analysisInputSchema>;

export const analysisResultSchema = z.object({
  analysis: analysisSchema,
  usage: z.object({ model: z.string(), inputTokens: z.number(), outputTokens: z.number(), latencyMs: z.number().optional() }),
  traceId: z.string().optional(),
});

export async function analyzeAd(
  input: AnalysisInput,
  trace?: { metadata?: Record<string, unknown>; tags?: string[] },
) {
  const started = Date.now();
  const res = await adAnalyst.generate(analystPrompt(input), {
    structuredOutput: { schema: analysisSchema },
    tracingOptions: { metadata: trace?.metadata, tags: trace?.tags },
  });
  if (!res.object) throw new Error('The analyst returned no structured output');
  // knownBrand must really come from the list: anything else is treated as a new brand.
  const known = input.knownBrands.find((b) => b.name === res.object.knownBrand);
  return {
    analysis: { ...res.object, knownBrand: known ? known.name : null },
    usage: {
      model: ANALYST_MODEL.id,
      inputTokens: res.usage?.inputTokens ?? 0,
      outputTokens: res.usage?.outputTokens ?? 0,
      latencyMs: Date.now() - started,
    },
    traceId: res.traceId,
  };
}
