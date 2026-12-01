import { z } from 'zod';

/** Input of the counter-ad workflow, assembled by core-api (step 1, "context": no AI). */
export const counterAdInputSchema = z.object({
  counterAdId: z.string(),
  /** Session of the competitor ad (Langfuse tag, for the reset). */
  sessionId: z.string().optional(),
  attempt: z.number().int(),
  /** The competitor's ad heard on air (analysis in French, as heard). */
  ad: z.object({
    brand: z.string(),
    advertiser: z.string(),
    sector: z.string(),
    station: z.string(),
    message: z.string().nullable(),
    offer: z.string().nullable(),
    target: z.string().nullable(),
    callToAction: z.string().nullable(),
    transcript: z.string(),
  }),
  /** Where and when the competitor airs (computed by core-api from the ads table). */
  history: z.object({
    airings: z.number(),
    stations: z.array(z.string()),
    slots: z.array(z.string()),
  }),
  /** Fictional brand on whose behalf the counter-ad is written. */
  brand: z.object({
    name: z.string(),
    sector: z.string(),
    positioning: z.string(),
    products: z.array(z.string()),
    tone: z.string(),
  }),
  goal: z.enum(['counter_offer', 'differentiate', 'same_audience']),
  format: z.union([z.literal(20), z.literal(30)]),
  /** Angles already tried: the strategist must find something else. */
  triedAngles: z.array(z.string()),
  /** Sector rules (French law), e.g. the health notice for food ads. */
  rules: z.array(z.string()),
  /** Legal notice that must be read, in French, or null. */
  requiredLegal: z.string().nullable(),
  voice: z.object({ speakingRate: z.number(), pitch: z.number() }),
  /** V8: the competitor ad's id (read tools). */
  adId: z.string().optional(),
  /** V8: the competitor's airings by station and busiest hours (media plan tool). */
  airing: z
    .object({
      airings: z.number(),
      stations: z.array(z.object({ station: z.string(), count: z.number() })),
      slots: z.array(z.object({ slot: z.string(), count: z.number() })),
      rationale: z.string(),
    })
    .optional(),
});
export type CounterAdInput = z.infer<typeof counterAdInputSchema>;

export const angleSchema = z.object({
  title: z.string().describe('short name of the angle, in French'),
  idea: z.string().describe('one or two sentences, in French'),
});

export const strategySchema = z.object({
  angles: z.array(angleSchema).length(3),
  chosen: z.number().int().min(0).max(2),
  justification: z.string().describe('why this angle, in French'),
});
export type Strategy = z.infer<typeof strategySchema>;

export const scriptSchema = z.object({
  ssml: z.string().describe('the full spot as SSML, <speak>…</speak>, in French'),
  voiceDirections: z.string().describe('directions for the voice, in French'),
});
export type Script = z.infer<typeof scriptSchema>;

export const judgementSchema = z.object({
  clarity: z.number().int().min(1).max(5),
  hook: z.number().int().min(1).max(5),
  angleConsistency: z.number().int().min(1).max(5),
  disparagesCompetitor: z.boolean(),
  notes: z.string().describe('concrete rewrite notes, in French'),
});
export type Judgement = z.infer<typeof judgementSchema>;

export const usageSchema = z.object({
  service: z.string(),
  model: z.string(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  characters: z.number().optional(),
  latencyMs: z.number().optional(),
});
export type Usage = z.infer<typeof usageSchema>;

export const spotSchema = z.object({
  key: z.string(),
  durationS: z.number(),
  voiceDurationS: z.number(),
  speakingRate: z.number(),
  pitch: z.number(),
  provider: z.string(),
  cached: z.boolean(),
});
export type Spot = z.infer<typeof spotSchema>;

/** V8: media plan proposed by the riposte agent (French free text). */
export const mediaPlanSchema = z.object({
  stations: z.array(z.string()).min(1).describe('station ids, e.g. nrj'),
  slots: z.array(z.string()).describe('time slots, e.g. "11h–12h"'),
  airingsPerDay: z.number().int().min(1).max(30),
  rationale: z.string().describe('why, in French, one or two sentences'),
});
export type MediaPlan = z.infer<typeof mediaPlanSchema>;
