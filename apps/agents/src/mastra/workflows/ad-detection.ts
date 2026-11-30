import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import { detectAds, detectionResultSchema, detectionWindowSchema } from '../detection/detect';

// Called by core-api (create-run + start, without waiting); answers through
// POST {CORE_API_URL}/agents/detections. Only core-api writes to the database.

const passSchema = detectionWindowSchema.extend({
  passId: z.string(),
  sessionId: z.string(),
  station: z.string(),
});

const callbackSchema = passSchema.omit({ lines: true }).extend({
  result: detectionResultSchema.optional(),
  error: z.string().optional(),
});

const detect = createStep({
  id: 'detect',
  inputSchema: passSchema,
  outputSchema: callbackSchema,
  execute: async ({ inputData }) => {
    const { lines, ...pass } = inputData;
    try {
      const result = await detectAds(inputData, {
        metadata: { sessionId: pass.sessionId, station: pass.station, passId: pass.passId },
        // session:<id> lets a reset delete the session's traces in Langfuse.
        tags: ['ad-detection', pass.station, `session:${pass.sessionId}`],
      });
      return { ...pass, result };
    } catch (err) {
      // Reported to core-api, which decides what to do with a failed pass.
      return { ...pass, error: (err as Error).message.slice(0, 500) };
    }
  },
});

const callback = createStep({
  id: 'callback',
  inputSchema: callbackSchema,
  outputSchema: callbackSchema,
  execute: async ({ inputData }) => {
    const url = `${process.env.CORE_API_URL ?? 'http://localhost:3000'}/agents/detections`;
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(inputData),
      }).catch((err: Error) => err);
      if (!(res instanceof Error) && res.ok) return inputData;
      if (attempt >= 3) {
        const why = res instanceof Error ? res.message : `HTTP ${res.status}`;
        throw new Error(`core-api callback failed: ${why}`);
      }
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  },
});

export const adDetectionWorkflow = createWorkflow({
  id: 'ad-detection',
  description: 'Detects ads in a transcript window and posts the result back to core-api.',
  inputSchema: passSchema,
  outputSchema: callbackSchema,
})
  .then(detect)
  .then(callback)
  .commit();
