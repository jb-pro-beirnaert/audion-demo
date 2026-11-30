import { Agent } from '@mastra/core/agent';
import { DETECTOR_INSTRUCTIONS } from '../detection/prompt';

const required = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name} — add it to the root .env (see .env.example)`);
  return v;
};

/** Model id in Mastra's "provider/model" format, e.g. "openai/gpt-6-luna". */
export const DETECTOR_MODEL = required('DETECTOR_MODEL') as `${string}/${string}`;

/** Reads a transcript window and returns the ads it sees. No tools: it cannot write anything. */
export const adDetector = new Agent({
  id: 'ad-detector',
  name: 'Ad detector',
  description: 'Finds advertisements and their boundaries in a window of French radio transcript.',
  instructions: DETECTOR_INSTRUCTIONS,
  model: {
    id: DETECTOR_MODEL,
    url: process.env.LLM_BASE_URL || undefined,
    apiKey: required('LLM_API_KEY'),
  },
});
