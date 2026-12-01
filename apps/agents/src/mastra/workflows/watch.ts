import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import { AgentRun } from '../agent-events';
import { postToCore } from '../env';
import { runWatchAgent, watchInputSchema } from '../watch/watch';

// Watch workflow (specs/v9): started by core-api for a watched competitor's ad (code rules
// already passed); answers through POST {CORE_API_URL}/agents/watch/:decisionId.

const resultSchema = z.object({ decisionId: z.string() });

const decide = createStep({
  id: 'decide',
  inputSchema: watchInputSchema,
  outputSchema: resultSchema,
  execute: async ({ inputData: input }) => {
    const run = new AgentRun({ agent: 'watch', sessionId: input.sessionId, subject: { type: 'ad', id: input.adId } });
    try {
      const d = await runWatchAgent(input, {
        run,
        trace: { metadata: { adId: input.adId, decisionId: input.decisionId }, tags: ['watch', `session:${input.sessionId}`] },
      });
      await postToCore(`/agents/watch/${input.decisionId}`, { ...d, runId: run.id });
    } catch (err) {
      await postToCore(`/agents/watch/${input.decisionId}`, { error: (err as Error).message.slice(0, 500), runId: run.id });
    }
    return { decisionId: input.decisionId };
  },
});

export const watchWorkflow = createWorkflow({
  id: 'watch',
  description: 'Decides whether the persona answers a watched competitor ad, and posts it back to core-api.',
  inputSchema: watchInputSchema,
  outputSchema: resultSchema,
})
  .then(decide)
  .commit();
