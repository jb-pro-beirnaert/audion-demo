// Watch agent eval (V9): 12 annotated scenarios (a watched competitor's ad + its airings
// today + the sector's share of voice + the ripostes already decided + the budget) → the
// expected decision (riposte, skip, wait; some accept two). The tools read fixtures, so the
// eval needs no core-api. Reports decision accuracy and an LLM judgement of the justification.
//
// Usage (from apps/agents): npm run eval:watch
import { Agent } from '@mastra/core/agent';
import { z } from 'zod';
import { AgentRun, silentPost } from '../src/mastra/agent-events';
import { agentModel } from '../src/mastra/env';
import { mastra } from '../src/mastra/index';
import { runWatchAgent, type WatchInput, type WatchReader } from '../src/mastra/watch/watch';
import { pool, sendToLangfuse } from './lib/langfuse';
import { saveResult } from './lib/results';

const PANIER: WatchInput['persona'] = {
  name: 'Panier Volta',
  sector: 'retail',
  positioning: 'Le supermarché de proximité qui mise sur les produits locaux et les prix justes, sans carte de fidélité.',
  products: ['fruits et légumes de saison', 'produits locaux', 'prix bas toute l’année', 'drive gratuit'],
  tone: 'chaleureux, simple, malin',
  watch: { sectors: ['retail'], brands: ['Carrefour', 'E.Leclerc', 'Lidl', 'Intermarché'] },
};
const NEBULA: WatchInput['persona'] = {
  name: 'Nébula Mobile',
  sector: 'telecom',
  positioning: 'L’opérateur sans engagement et sans surprise : un prix fixe à vie, la 5G incluse, un service client basé en France.',
  products: ['forfait 5G 100 Go à 9,99 € à vie', 'box fibre sans engagement', 'smartphones reconditionnés'],
  tone: 'direct, moderne, rassurant',
  watch: { sectors: ['telecom'], brands: ['Bouygues Telecom', 'SFR', 'Orange'] },
};

type Riposte = { competitor: string; answeredAirTime: string; competitorOffer: string | null; angle: string | null; status: string };
type Scenario = {
  name: string;
  persona: WatchInput['persona'];
  ad: WatchInput['ad'];
  airings: { airings: number; byStation: Record<string, number>; offers: string[]; hours: string[] };
  sov: { brand: string; share: number; airings: number }[];
  ripostes: Riposte[];
  budget: { used: number; limit: number };
  expected: ('riposte' | 'skip' | 'wait')[];
};

const RETAIL_SOV = [
  { brand: 'Lidl', share: 44, airings: 6 },
  { brand: 'Carrefour', share: 15, airings: 8 },
  { brand: 'Cdiscount', share: 12, airings: 6 },
  { brand: 'Intermarché', share: 11, airings: 5 },
  { brand: 'E.Leclerc', share: 9, airings: 7 },
];
const TELECOM_SOV = [
  { brand: 'Bouygues Telecom', share: 68, airings: 5 },
  { brand: 'SFR', share: 17, airings: 1 },
  { brand: 'Orange', share: 15, airings: 1 },
];
const ad = (a: Partial<WatchInput['ad']> & { brand: string }): WatchInput['ad'] => ({
  sector: 'retail', station: 'nrj', airedAt: '2026-11-30 11:40', durationS: 30, message: null, offer: null, target: null, ...a,
});

const SCENARIOS: Scenario[] = [
  {
    name: 'Lidl, strong grocery offer, repeated, nothing answered yet',
    persona: PANIER,
    ad: ad({ brand: 'Lidl', offer: 'Pintade origine France à 6,99 € le kilo', message: 'Des prix bas pour un Noël français', target: 'familles' }),
    airings: { airings: 6, byStation: { nrj: 2, rtl: 2, skyrock: 2 }, offers: ['Pintade origine France à 6,99 € le kilo'], hours: ['11h', '12h'] },
    sov: RETAIL_SOV, ripostes: [], budget: { used: 0, limit: 5 }, expected: ['riposte'],
  },
  {
    name: 'Boulanger, TV promotion (not groceries)',
    persona: PANIER,
    ad: ad({ brand: 'Boulanger', offer: 'Smart TV Mini LED LG 55 pouces 4K à 699 € au lieu de 899 €', message: 'Les bons plans high-tech de Noël' }),
    airings: { airings: 4, byStation: { nrj: 2, rtl: 1, skyrock: 1 }, offers: ['Smart TV à 699 €'], hours: ['12h'] },
    sov: RETAIL_SOV, ripostes: [], budget: { used: 0, limit: 5 }, expected: ['skip'],
  },
  {
    name: 'Cdiscount, Black Friday electronics',
    persona: PANIER,
    ad: ad({ brand: 'Cdiscount', offer: 'Promotions Black Friday jusqu’au 30 novembre', message: 'Les meilleures affaires high-tech et maison' }),
    airings: { airings: 6, byStation: { nrj: 3, rtl: 2, skyrock: 1 }, offers: ['Black Friday'], hours: ['11h'] },
    sov: RETAIL_SOV, ripostes: [], budget: { used: 1, limit: 5 }, expected: ['skip'],
  },
  {
    name: 'Intermarché, same campaign already answered 45 min ago',
    persona: PANIER,
    ad: ad({ brand: 'Intermarché', airedAt: '2026-11-30 12:25', offer: '15 € en bon d’achat tous les 30 € au rayon surgelés', message: 'Noël sans stress' }),
    airings: { airings: 5, byStation: { nrj: 2, rtl: 2, skyrock: 1 }, offers: ['15 € en bon d’achat tous les 30 €'], hours: ['11h', '12h'] },
    sov: RETAIL_SOV,
    ripostes: [{ competitor: 'Intermarché', answeredAirTime: '2026-11-30 11:40', competitorOffer: '15 € en bon d’achat tous les 30 € au rayon surgelés', angle: 'Le frais d’ici, sans bon à découper', status: 'awaiting_approval' }],
    budget: { used: 1, limit: 5 }, expected: ['skip'],
  },
  {
    name: 'E.Leclerc, first airing, brand image, no offer',
    persona: PANIER,
    ad: ad({ brand: 'E.Leclerc', message: 'Leclerc, le pouvoir d’achat depuis toujours', durationS: 20 }),
    airings: { airings: 1, byStation: { rtl: 1 }, offers: [], hours: ['11h'] },
    sov: RETAIL_SOV, ripostes: [], budget: { used: 0, limit: 5 }, expected: ['wait', 'skip'],
  },
  {
    name: 'Lidl, budget nearly spent, image ad without offer',
    persona: PANIER,
    ad: ad({ brand: 'Lidl', message: 'Lidl, partenaire des producteurs français', offer: null }),
    airings: { airings: 2, byStation: { nrj: 1, skyrock: 1 }, offers: [], hours: ['12h'] },
    sov: RETAIL_SOV,
    ripostes: ['Carrefour', 'Intermarché', 'E.Leclerc', 'Carrefour'].map((c, i) => ({ competitor: c, answeredAirTime: `2026-11-30 0${8 + i}:30`, competitorOffer: null, angle: null, status: 'approved' })),
    budget: { used: 4, limit: 5 }, expected: ['skip', 'wait'],
  },
  {
    name: 'Carrefour attacks our positioning (local products, low prices)',
    persona: PANIER,
    ad: ad({ brand: 'Carrefour', offer: 'Fruits et légumes de saison des producteurs de la région à prix bas toute l’année', message: 'Le local au meilleur prix, c’est chez Carrefour' }),
    airings: { airings: 9, byStation: { nrj: 4, rtl: 2, skyrock: 3 }, offers: ['Fruits et légumes locaux à prix bas'], hours: ['11h', '13h'] },
    sov: RETAIL_SOV, ripostes: [], budget: { used: 1, limit: 5 }, expected: ['riposte'],
  },
  {
    name: 'Intermarché, local produce at producer prices, 3 airings',
    persona: PANIER,
    ad: ad({ brand: 'Intermarché', offer: 'Fruits et légumes locaux au prix producteur, -20 % ce week-end', message: 'Les producteurs d’ici chez Intermarché' }),
    airings: { airings: 3, byStation: { rtl: 2, nrj: 1 }, offers: ['-20 % sur les fruits et légumes locaux'], hours: ['12h'] },
    sov: RETAIL_SOV, ripostes: [], budget: { used: 1, limit: 5 }, expected: ['riposte'],
  },
  {
    name: 'Nébula: Bouygues 5G offer saturating Skyrock',
    persona: NEBULA,
    ad: ad({ brand: 'Bouygues Telecom', sector: 'telecom', station: 'skyrock', offer: 'Forfait 5G 130 Go à 10,99 € par mois pendant un an', message: 'La 5G pour tous', target: 'jeunes' }),
    airings: { airings: 5, byStation: { skyrock: 4, nrj: 1 }, offers: ['Forfait 5G 130 Go à 10,99 €'], hours: ['11h', '12h'] },
    sov: TELECOM_SOV, ripostes: [], budget: { used: 0, limit: 5 }, expected: ['riposte'],
  },
  {
    name: 'Nébula: Orange brand image, single airing',
    persona: NEBULA,
    ad: ad({ brand: 'Orange', sector: 'telecom', station: 'skyrock', message: 'Orange, le réseau de confiance', durationS: 20 }),
    airings: { airings: 1, byStation: { skyrock: 1 }, offers: [], hours: ['12h'] },
    sov: TELECOM_SOV, ripostes: [], budget: { used: 0, limit: 5 }, expected: ['wait', 'skip'],
  },
  {
    name: 'Nébula: SFR fibre offer already answered 40 min ago',
    persona: NEBULA,
    ad: ad({ brand: 'SFR', sector: 'telecom', station: 'skyrock', airedAt: '2026-11-30 12:20', offer: 'Box fibre à 19,99 € par mois pendant un an', message: 'La fibre SFR' }),
    airings: { airings: 2, byStation: { skyrock: 2 }, offers: ['Box fibre à 19,99 €'], hours: ['11h', '12h'] },
    sov: TELECOM_SOV,
    ripostes: [{ competitor: 'SFR', answeredAirTime: '2026-11-30 11:40', competitorOffer: 'Box fibre à 19,99 € par mois pendant un an', angle: 'Sans engagement, pour de vrai', status: 'approved' }],
    budget: { used: 1, limit: 5 }, expected: ['skip'],
  },
  {
    name: 'Carrefour, Ferrero chocolate boxes discount',
    persona: PANIER,
    ad: ad({ brand: 'Carrefour', offer: 'Les deux coffrets Ferrero Collection à 15,43 €, 50 % de remise sur le deuxième', message: 'Les chocolats de Noël moins chers' }),
    airings: { airings: 8, byStation: { nrj: 4, rtl: 2, skyrock: 2 }, offers: ['Coffrets Ferrero -50 % sur le deuxième'], hours: ['13h'] },
    sov: RETAIL_SOV, ripostes: [], budget: { used: 1, limit: 5 }, expected: ['skip', 'riposte'],
  },
];

const judge = new Agent({
  id: 'watch-eval-judge',
  name: 'Watch decision judge',
  instructions: `You judge the justification of a competitive watch decision for a French radio advertiser (French text).
Score 1 to 5: 5 = concrete (cites figures or facts from the situation), consistent with the decision, relevant to the advertiser's positioning; 1 = generic or contradictory.`,
  model: agentModel('WATCH_MODEL'),
});

const results = await pool(SCENARIOS, 3, async (s) => {
  const reader: WatchReader = {
    competitorAirings: async () => s.airings,
    shareOfVoice: async () => s.sov,
    ripostes: async () => ({ ripostes: s.ripostes, budget: s.budget }),
  };
  const input: WatchInput = { decisionId: 'eval', sessionId: 'eval', adId: 'eval', day: '2026-11-30', persona: s.persona, ad: s.ad, budget: s.budget };
  try {
    const d = await runWatchAgent(input, { run: new AgentRun({ agent: 'watch' }, silentPost), reader, trace: { tags: ['eval', 'watch'] } });
    const ok = s.expected.includes(d.decision);
    const j = await judge.generate(
      `Advertiser: ${s.persona.name} — ${s.persona.positioning}\nCompetitor ad: ${s.ad.brand}, offer: ${s.ad.offer ?? '—'}, message: ${s.ad.message ?? '—'}\nDecision: ${d.decision}\nJustification: ${d.justification}`,
      { structuredOutput: { schema: z.object({ score: z.number().int().min(1).max(5), comment: z.string() }) } },
    );
    const score = j.object?.score ?? 0;
    console.log(`${ok ? '✓' : '✗'} ${s.name} — ${d.decision}${d.goal ? ` (${d.goal}, ${d.format} s)` : ''}, expected ${s.expected.join('/')}; judge ${score}/5; ${d.stats.toolCalls} tool calls\n    ${d.justification}`);
    return { ok, score, toolCalls: d.stats.toolCalls, tokens: d.stats.inputTokens + d.stats.outputTokens };
  } catch (err) {
    console.log(`✗ ${s.name} — failed: ${(err as Error).message}`);
    return { ok: false, score: 0, toolCalls: 0, tokens: 0 };
  }
});

const n = results.length || 1;
const scores = {
  decision_accuracy: results.filter((r) => r.ok).length / n,
  justification_average: results.reduce((a, r) => a + r.score, 0) / n,
  tool_calls_average: results.reduce((a, r) => a + r.toolCalls, 0) / n,
  tokens_average: results.reduce((a, r) => a + r.tokens, 0) / n,
};
const model = process.env.WATCH_MODEL || process.env.DETECTOR_MODEL;
console.log(`\nWatch ${model} — ${results.length} scenarios`);
for (const [k, v] of Object.entries(scores)) console.log(`  ${k.padEnd(24)} ${k.endsWith('accuracy') ? `${(100 * v).toFixed(0)} %` : v.toFixed(2)}`);
const traceId = await sendToLangfuse('eval-watch', { model, scenarios: results.length }, scores);
saveResult('watch', { model, scenarios: results.length, scores, traceId });
await mastra.shutdown();
