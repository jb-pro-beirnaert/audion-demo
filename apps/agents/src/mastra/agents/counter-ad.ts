import { Agent } from '@mastra/core/agent';
import { COPYWRITER_INSTRUCTIONS, CRITIC_INSTRUCTIONS, STRATEGIST_INSTRUCTIONS } from '../counter-ad/prompts';
import { agentModel } from '../env';

// Counter-ad agents (specs/v4). None has tools: they only return validated structured output.

export const COUNTER_AD_MODEL = agentModel('COUNTER_AD_MODEL');

export const strategist = new Agent({
  id: 'counter-ad-strategist',
  name: 'Counter-ad strategist',
  description: 'Proposes 3 angles to answer a competitor ad and picks the best one.',
  instructions: STRATEGIST_INSTRUCTIONS,
  model: COUNTER_AD_MODEL,
});

export const copywriter = new Agent({
  id: 'counter-ad-copywriter',
  name: 'Counter-ad copywriter',
  description: 'Writes the French SSML script of a 20 or 30 s radio spot.',
  instructions: COPYWRITER_INSTRUCTIONS,
  model: COUNTER_AD_MODEL,
});

export const critic = new Agent({
  id: 'counter-ad-critic',
  name: 'Counter-ad critic',
  description: 'Judges a counter-ad script: clarity, hook, consistency with the angle.',
  instructions: CRITIC_INSTRUCTIONS,
  model: COUNTER_AD_MODEL,
});
