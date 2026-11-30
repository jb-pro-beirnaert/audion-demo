// Minimal OpenAI-compatible chat client with JSON-schema output (V0, throwaway).
import { requireEnv } from "./env.ts";

export type Usage = { prompt_tokens: number; completion_tokens: number; total_tokens: number };

export async function chatJson<T>(opts: {
  model: string;
  system: string;
  user: string;
  schemaName: string;
  schema: object;
}): Promise<{ data: T; usage: Usage; elapsedMs: number }> {
  const baseUrl = requireEnv("LLM_BASE_URL");
  const key = requireEnv("LLM_API_KEY");
  const body = {
    model: opts.model,
    messages: [
      { role: "system", content: opts.system },
      { role: "user", content: opts.user },
    ],
    response_format: { type: "json_schema", json_schema: { name: opts.schemaName, strict: true, schema: opts.schema } },
  };
  const t0 = Date.now();
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < 6) {
        await new Promise((r) => setTimeout(r, 5000 * attempt));
        continue;
      }
      throw new Error(`LLM HTTP ${res.status}: ${text.slice(0, 500)}`);
    }
    const json = (await res.json()) as { choices: { message: { content: string } }[]; usage: Usage };
    return { data: JSON.parse(json.choices[0]!.message.content) as T, usage: json.usage, elapsedMs: Date.now() - t0 };
  }
}
