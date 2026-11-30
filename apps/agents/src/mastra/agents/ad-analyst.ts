import { Agent } from '@mastra/core/agent';
import { ANALYST_INSTRUCTIONS } from '../analysis/prompt';
import { agentModel } from '../env';

export const ANALYST_MODEL = agentModel('ANALYST_MODEL');

/** Reads one closed ad and describes it. No tools: it cannot write anything. */
export const adAnalyst = new Agent({
  id: 'ad-analyst',
  name: 'Ad analyst',
  description: 'Describes a French radio ad: brand, advertiser, sector, type, message, offer, target.',
  instructions: ANALYST_INSTRUCTIONS,
  model: ANALYST_MODEL,
});
