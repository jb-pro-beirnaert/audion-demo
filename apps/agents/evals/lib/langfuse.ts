import { randomUUID } from 'node:crypto';

/** Sends an eval run to Langfuse as a trace carrying the scores (skipped without keys). */
export async function sendToLangfuse(name: string, metadata: Record<string, unknown>, scores: Record<string, number>, tags: string[] = ['eval']): Promise<string | null> {
  const { LANGFUSE_PUBLIC_KEY: pk, LANGFUSE_SECRET_KEY: sk } = process.env;
  if (!pk || !sk) {
    console.log('Langfuse keys not set: results not sent.');
    return null;
  }
  const base = process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com';
  const traceId = randomUUID();
  const now = new Date().toISOString();
  const batch = [
    { id: randomUUID(), timestamp: now, type: 'trace-create', body: { id: traceId, name, metadata, tags } },
    ...Object.entries(scores).map(([k, value]) => ({
      id: randomUUID(), timestamp: now, type: 'score-create', body: { id: randomUUID(), traceId, name: k, value },
    })),
  ];
  const res = await fetch(`${base}/api/public/ingestion`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${pk}:${sk}`).toString('base64')}` },
    body: JSON.stringify({ batch }),
  });
  console.log(res.ok ? `Sent to Langfuse (trace ${traceId}).` : `Langfuse HTTP ${res.status}: ${await res.text()}`);
  return res.ok ? traceId : null;
}

/** Runs fn over items with at most `n` in flight. */
export async function pool<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

/** Lowercase, no accents, letters and digits only: "E.Leclerc" → "eleclerc". */
export const normalise = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
