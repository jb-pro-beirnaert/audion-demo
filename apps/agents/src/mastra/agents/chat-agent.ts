import { Agent } from '@mastra/core/agent';
import { chatInstructions } from '../chat/prompt';
import { agentModel } from '../env';

export const CHAT_MODEL = agentModel('CHAT_MODEL');

/** Answers questions on the ad market with the MCP server's read-only tools (given per call). */
export const chatAgent = new Agent({
  id: 'chat-agent',
  name: 'Ad intelligence chat',
  description: 'Answers questions about the radio ad market with read-only tools.',
  instructions: () => chatInstructions(),
  model: CHAT_MODEL,
});
