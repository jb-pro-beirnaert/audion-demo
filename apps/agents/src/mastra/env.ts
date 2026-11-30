// Environment helpers shared by the agents: fail fast with a clear message.

export const required = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name} — add it to the root .env (see .env.example)`);
  return v;
};

/** Model id in Mastra's "provider/model" format, e.g. "openai/gpt-6-luna". */
export type ModelId = `${string}/${string}`;

/**
 * Model of one agent: its own variable (e.g. ANALYST_MODEL), falling back to DETECTOR_MODEL,
 * on the OpenAI-compatible endpoint LLM_BASE_URL / LLM_API_KEY.
 */
export function agentModel(variable: string) {
  const id = (process.env[variable] || required('DETECTOR_MODEL')) as ModelId;
  return { id, url: process.env.LLM_BASE_URL || undefined, apiKey: required('LLM_API_KEY') };
}

/** POSTs a workflow result to core-api, with a few retries (core-api restarts in dev mode). */
export async function postToCore(path: string, body: unknown) {
  const url = `${process.env.CORE_API_URL ?? 'http://localhost:3000'}${path}`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch((err: Error) => err);
    if (!(res instanceof Error) && res.ok) return;
    if (attempt >= 3) {
      const why = res instanceof Error ? res.message : `HTTP ${res.status}`;
      throw new Error(`core-api callback ${path} failed: ${why}`);
    }
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
}
