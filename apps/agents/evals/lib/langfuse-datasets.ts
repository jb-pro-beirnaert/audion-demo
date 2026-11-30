// Langfuse datasets and experiment runs (public API), so experiments can be compared side
// by side in Langfuse: one dataset item per test-set excerpt, one dataset run per variant.
import { randomUUID } from 'node:crypto';

const base = () => process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com';
const auth = () => {
  const { LANGFUSE_PUBLIC_KEY: pk, LANGFUSE_SECRET_KEY: sk } = process.env;
  return pk && sk ? `Basic ${Buffer.from(`${pk}:${sk}`).toString('base64')}` : null;
};

async function call(method: string, path: string, body?: unknown) {
  const a = auth();
  if (!a) throw new Error('Langfuse keys not set');
  const res = await fetch(`${base()}/api/public/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: a },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Langfuse ${method} ${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

export const langfuseEnabled = () => auth() !== null;

/** Creates the dataset if needed and upserts its items (stable ids). */
export async function ensureDataset(name: string, description: string, items: { id: string; input: unknown; expectedOutput: unknown; metadata?: unknown }[]) {
  await call('POST', 'datasets', { name, description }).catch(() => undefined); // already exists
  for (const item of items) await call('POST', 'dataset-items', { datasetName: name, ...item });
}

/** One trace per item and variant, carrying its scores, linked to the dataset run. */
export async function logRunItem(args: {
  dataset: string;
  runName: string;
  runDescription: string;
  itemId: string;
  input: unknown;
  output: unknown;
  scores: Record<string, number>;
  metadata: Record<string, unknown>;
}) {
  const traceId = randomUUID();
  const now = new Date().toISOString();
  await call('POST', 'ingestion', {
    batch: [
      { id: randomUUID(), timestamp: now, type: 'trace-create', body: { id: traceId, name: `experiment-${args.runName}`, input: args.input, output: args.output, metadata: args.metadata, tags: ['experiment'] } },
      ...Object.entries(args.scores).map(([name, value]) => ({ id: randomUUID(), timestamp: now, type: 'score-create', body: { id: randomUUID(), traceId, name, value } })),
    ],
  });
  await call('POST', 'dataset-run-items', {
    runName: args.runName,
    runDescription: args.runDescription,
    datasetItemId: args.itemId,
    traceId,
    metadata: args.metadata,
  });
  return traceId;
}
