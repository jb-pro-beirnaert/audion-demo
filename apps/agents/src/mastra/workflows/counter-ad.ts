import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import { AgentRun } from '../agent-events';
import { postToCore } from '../env';
import { judgeScript, runStrategy, textToSsml, voiceSpot, writeScript } from '../counter-ad/pipeline';
import { runRiposteAgent } from '../counter-ad/riposte';
import { counterAdInputSchema, spotSchema, type CounterAdInput } from '../counter-ad/types';

// Counter-ad workflow (specs/v4): context → strategist → copywriter ⇄ critic (3 attempts
// max) → voice and mix → a single pause for human approval. Every step is reported to
// core-api (POST /agents/counter-ads/:id/events), which relays it over SSE.

/** Maximum copywriter attempts (first draft + rewrites). */
export const MAX_ATTEMPTS = 3;

/** V8: "agent" (riposte agent with tools, default) or "pipeline" (the V4 chain, kept for comparison). */
export const counterAdMode = () => (process.env.COUNTER_AD_MODE === 'pipeline' ? 'pipeline' : 'agent');

const emit = (input: Pick<CounterAdInput, 'counterAdId' | 'attempt'>, step: string, status: string, data: Record<string, unknown> = {}) =>
  postToCore(`/agents/counter-ads/${input.counterAdId}/events`, { attempt: input.attempt, step, status, data });

const producedSchema = z.object({
  ssml: z.string(),
  spot: spotSchema,
});

const produce = createStep({
  id: 'produce',
  inputSchema: counterAdInputSchema,
  outputSchema: producedSchema,
  execute: async ({ inputData: input }) => {
    const trace = (step: string) => ({
      metadata: { counterAdId: input.counterAdId, attempt: input.attempt, step },
      tags: ['counter-ad', step, ...(input.sessionId ? [`session:${input.sessionId}`] : [])],
    });
    try {
      if (counterAdMode() === 'agent') return await produceWithAgent(input, trace);

      await emit(input, 'context', 'done', { rules: input.rules, requiredLegal: input.requiredLegal, history: input.history, mode: 'pipeline' });

      await emit(input, 'strategy', 'running');
      const s = await runStrategy(input, trace('strategy'));
      const angle = s.strategy.angles[s.strategy.chosen]!;
      await emit(input, 'strategy', 'done', { ...s.strategy, angle, usage: [s.usage], traceId: s.traceId });

      let notes: string[] = [];
      let previous: string | null = null;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const last = attempt === MAX_ATTEMPTS;
        await emit(input, 'copy', 'running', { n: attempt });
        const w = await writeScript(input, angle, notes, previous, trace('copy'));
        await emit(input, 'copy', 'done', { n: attempt, ...w.script, usage: [w.usage], traceId: w.traceId });

        await emit(input, 'critic', 'running', { n: attempt });
        const j = await judgeScript(input, angle, w.script, trace('critic'));
        await emit(input, 'critic', 'done', {
          n: attempt,
          pass: j.pass,
          checks: j.checks,
          judgement: j.judgement,
          average: j.average,
          notes: j.notes,
          usage: [j.usage],
          traceId: j.traceId,
        });
        previous = w.script.ssml;
        if (!j.pass && !last) {
          notes = j.notes;
          continue;
        }

        await emit(input, 'voice', 'running', { n: attempt });
        const v = await voiceSpot({
          ssml: w.script.ssml,
          format: input.format,
          voice: input.voice,
          keyPrefix: `counter-ads/${input.counterAdId}/${input.attempt}`,
          force: last,
        });
        if (v.tooLong) {
          const cut = Math.ceil((v.voiceS - v.limit) * 2.5);
          await emit(input, 'voice', 'done', { n: attempt, tooLong: true, voiceS: v.voiceS, limitS: v.limit, usage: v.usage });
          notes = [`La voix dure ${v.voiceS.toFixed(1)} s pour ${v.limit.toFixed(1)} s maximum : retire au moins ${cut} mots.`];
          continue;
        }
        await emit(input, 'voice', 'done', { n: attempt, spot: v.spot, usage: v.usage });
        return { ssml: w.script.ssml, spot: v.spot };
      }
      throw new Error('No spot produced'); // unreachable: the last attempt is always voiced
    } catch (err) {
      await emit(input, 'error', 'failed', { message: (err as Error).message.slice(0, 500) }).catch(() => undefined);
      throw err;
    }
  },
});

/**
 * V8 agent mode: the riposte agent does strategy, writing, checks, critic and voice itself
 * (reported as agent events); the result is then reported as the V4 steps, so the counter-ad
 * row and the approval flow stay the same. Costs come with the agent events (none here).
 */
async function produceWithAgent(input: CounterAdInput, trace: (step: string) => { metadata: Record<string, unknown>; tags: string[] }) {
  const subject = { type: 'counter_ad', id: input.counterAdId, attempt: input.attempt };
  const run = new AgentRun({ agent: 'riposte', sessionId: input.sessionId, subject });
  await emit(input, 'context', 'done', { rules: input.rules, requiredLegal: input.requiredLegal, history: input.history, mode: 'agent', runId: run.id });
  const r = await runRiposteAgent(input, {
    run,
    criticRun: () => new AgentRun({ agent: 'critic', sessionId: input.sessionId, parentRunId: run.id, subject }),
    trace: trace('riposte'),
    produceSpot: true,
    keyPrefix: `counter-ads/${input.counterAdId}/${input.attempt}`,
  });
  await emit(input, 'strategy', 'done', { ...r.strategy, mediaPlan: r.mediaPlan, stats: r.stats });
  await emit(input, 'copy', 'done', { n: Math.max(1, r.stats.criticCalls), ssml: r.ssml, voiceDirections: r.voiceDirections });
  if (r.critic) {
    await emit(input, 'critic', 'done', {
      n: r.stats.criticCalls,
      pass: r.critic.pass,
      checks: r.critic.checks,
      judgement: r.critic.judgement,
      average: r.critic.average,
      notes: r.critic.notes,
    });
  }
  await emit(input, 'voice', 'done', { spot: r.spot });
  return { ssml: r.ssml, spot: r.spot! };
}

const approval = createStep({
  id: 'approval',
  inputSchema: producedSchema,
  outputSchema: z.object({ decision: z.enum(['approve', 'reject']), spotKey: z.string() }),
  resumeSchema: z.object({
    decision: z.enum(['approve', 'reject', 'edit']),
    /** Current script (SSML), kept by core-api across edits. */
    ssml: z.string().optional(),
    /** Edited plain text (edit): converted to SSML and synthesised again. */
    text: z.string().optional(),
    voice: z.object({ speakingRate: z.number(), pitch: z.number() }).optional(),
    spotKey: z.string().optional(),
  }),
  suspendSchema: z.object({ spotKey: z.string() }),
  execute: async ({ inputData, resumeData, suspend, getInitData }) => {
    const input = getInitData() as CounterAdInput;
    if (!resumeData) {
      await emit(input, 'approval', 'waiting', { spot: inputData.spot });
      return await suspend({ spotKey: inputData.spot.key });
    }
    const spotKey = resumeData.spotKey ?? inputData.spot.key;
    if (resumeData.decision === 'edit') {
      const ssml = resumeData.text ? textToSsml(resumeData.text) : (resumeData.ssml ?? inputData.ssml);
      await emit(input, 'voice', 'running', { edited: true });
      const v = await voiceSpot({
        ssml,
        format: input.format,
        voice: resumeData.voice ?? input.voice,
        keyPrefix: `counter-ads/${input.counterAdId}/${input.attempt}`,
        force: true,
      });
      if (v.tooLong) throw new Error('Edited text too long for the format');
      await emit(input, 'voice', 'done', { edited: true, ssml, spot: v.spot, usage: v.usage });
      await emit(input, 'approval', 'waiting', { spot: v.spot });
      return await suspend({ spotKey: v.spot.key });
    }
    await emit(input, 'approval', resumeData.decision === 'approve' ? 'approved' : 'rejected', { spotKey });
    return { decision: resumeData.decision, spotKey };
  },
});

export const counterAdWorkflow = createWorkflow({
  id: 'counter-ad',
  description: 'From a competitor ad to a generated spot, with a single pause for human approval.',
  inputSchema: counterAdInputSchema,
  outputSchema: z.object({ decision: z.enum(['approve', 'reject']), spotKey: z.string() }),
})
  .then(produce)
  .then(approval)
  .commit();
