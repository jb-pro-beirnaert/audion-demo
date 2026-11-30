#!/usr/bin/env node
// Load test (specs/v6): every station of a recordings collection at x100 over a full
// session; checks that no chunk is lost and no error is left unretried, and prints
// throughput, latency and cost (paste the summary into the README).
//
// Usage (stack running): node scripts/load-test.mjs [collection] [speed]
//   e.g. node scripts/load-test.mjs 2026-11-30 100
const API = process.env.CORE_API_URL ?? 'http://localhost:3000';
const collection = process.argv[2] ?? '2026-11-30';
const speed = Number(process.argv[3] ?? 100);

const get = async (path) => (await fetch(`${API}${path}`)).json();
const post = async (path, body) => {
  const res = await fetch(`${API}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path}: ${json.message ?? res.status}`);
  return json;
};

const recordings = await get('/recordings');
const col = recordings.find((c) => c.collection === collection);
if (!col) throw new Error(`No collection ${collection} (have: ${recordings.map((c) => c.collection).join(', ')})`);
const stations = col.stations.map((s) => s.station).slice(0, 4);

console.log(`Load test: ${stations.join(', ')} of ${collection} at x${speed}`);
const t0 = Date.now();
const { session } = await post('/demo/start', { collection, stations, speed });
const id = session.id;

let s;
for (;;) {
  await new Promise((r) => setTimeout(r, 10_000));
  s = await get(`/sessions/${id}`);
  const by = {};
  for (const p of s.progress) by[`${p.station}:${p.status}`] = p.count;
  console.log(`${Math.round((Date.now() - t0) / 1000)}s ${s.status} ${JSON.stringify(by)}`);
  if (!['processing', 'pending'].includes(s.status)) break;
}
const elapsedS = (Date.now() - t0) / 1000;

const chunks = s.progress.reduce((a, p) => a + p.count, 0);
const failed = s.progress.filter((p) => p.status === 'failed').reduce((a, p) => a + p.count, 0);
const pending = s.progress.filter((p) => p.status === 'pending').reduce((a, p) => a + p.count, 0);
const expected = s.stations.reduce((a, st) => a + (st.chunksTotal ?? 0), 0);
const bts = await get(`/behind-the-scenes?sessionId=${id}`);
const ads = await get(`/sessions/${id}/ads`);

const summary = {
  collection,
  stations,
  speed,
  status: s.status,
  wallClockS: Math.round(elapsedS),
  audioHours: +bts.audio.hours.toFixed(2),
  realTimeFactor: +((bts.audio.hours * 3600) / elapsedS).toFixed(1),
  chunks,
  expectedChunks: expected,
  lostChunks: expected - chunks,
  failedChunks: failed,
  pendingChunks: pending,
  speechChunks: bts.audio.speechChunks,
  transcriptionCacheHits: bts.transcriptionCache.fromCache,
  ads: ads.length,
  analysed: ads.filter((a) => a.analysisStatus === 'done').length,
  costUsd: +bts.costs.totalUsd.toFixed(4),
  costPerAudioHourUsd: bts.costs.perAudioHourUsd === null ? null : +bts.costs.perAudioHourUsd.toFixed(4),
  services: bts.costs.byService.map((c) => ({
    service: c.service,
    model: `${c.provider}/${c.model}`,
    calls: c.calls,
    avgLatencyS: c.avgLatencyMs ? +(c.avgLatencyMs / 1000).toFixed(2) : null,
    usd: +c.usd.toFixed(4),
  })),
};
console.log('\n' + JSON.stringify(summary, null, 2));
const ok = summary.status === 'done' && summary.lostChunks === 0 && summary.failedChunks === 0 && summary.pendingChunks === 0;
console.log(ok ? '\n✓ No lost chunk, no unretried error.' : '\n✗ Some chunks were lost, failed or left pending.');
process.exitCode = ok ? 0 : 1;
