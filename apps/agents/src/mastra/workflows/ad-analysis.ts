import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import { analysisInputSchema, analysisResultSchema, analyzeAd } from '../analysis/analyze';
import { postToCore } from '../env';

// Called by core-api once per closed ad (create-run + start, without waiting); answers
// through POST {CORE_API_URL}/agents/analyses. Only core-api writes to the database.

const callbackSchema = z.object({
  adId: z.string(),
  sessionId: z.string(),
  result: analysisResultSchema.optional(),
  error: z.string().optional(),
});

const analyze = createStep({
  id: 'analyze',
  inputSchema: analysisInputSchema,
  outputSchema: callbackSchema,
  execute: async ({ inputData }) => {
    const { adId, sessionId, station } = inputData;
    try {
      const result = await analyzeAd(inputData, {
        metadata: { adId, sessionId, station },
        tags: ['ad-analysis', station, `session:${sessionId}`],
      });
      return { adId, sessionId, result };
    } catch (err) {
      return { adId, sessionId, error: (err as Error).message.slice(0, 500) };
    }
  },
});

const callback = createStep({
  id: 'callback',
  inputSchema: callbackSchema,
  outputSchema: callbackSchema,
  execute: async ({ inputData }) => {
    await postToCore('/agents/analyses', inputData);
    return inputData;
  },
});

export const adAnalysisWorkflow = createWorkflow({
  id: 'ad-analysis',
  description: 'Analyses one closed ad and posts the result back to core-api.',
  inputSchema: analysisInputSchema,
  outputSchema: callbackSchema,
})
  .then(analyze)
  .then(callback)
  .commit();
