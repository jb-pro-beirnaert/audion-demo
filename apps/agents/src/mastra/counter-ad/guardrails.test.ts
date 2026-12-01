import assert from 'node:assert/strict';
import { test } from 'node:test';
import { budgetRefusal, overTokenCap, scriptId, submissionReasons } from './guardrails';

// Unit tests of the riposte agent's guardrails (specs/v8): run with `npm test`.

const LEGAL = 'Offre valable dans la limite des stocks disponibles.';
// 75 words, brand ×2, legal notice last, competitor not named.
const GOOD = `<speak>Le goût d’ici, à prix juste. Chez <emphasis level="strong">Panier Volta</emphasis>, les fruits et légumes de saison viennent des producteurs de la région, cueillis la veille et vendus sans détour. Cette semaine, le panier fraîcheur est à petit prix, et le drive reste gratuit, sans carte ni condition cachée. Passez nous voir ou commandez en ligne en deux minutes, on prépare tout pour vous. Panier Volta, le supermarché d’à côté qui vous ressemble. <prosody rate="fast">${LEGAL}</prosody></speak>`;

const base = {
  ssml: GOOD,
  angleTitle: 'Le goût d’ici',
  triedAngles: [] as string[],
  format: 30,
  brand: 'Panier Volta',
  competitor: 'Carrefour',
  requiredLegal: LEGAL,
  critic: { id: scriptId(GOOD), pass: true, notes: [] as string[] },
  criticCalls: 1,
  maxCritic: 3,
  stations: ['nrj'],
};

test('a checked, reviewed and validated script is accepted', () => {
  assert.deepEqual(submissionReasons(base), []);
});

test('the critic must have reviewed this exact script', () => {
  assert.equal(submissionReasons({ ...base, critic: null }).length, 1);
  assert.match(submissionReasons({ ...base, critic: { ...base.critic, id: scriptId('<speak>autre texte</speak>') } })[0]!, /critique/);
});

test('the critic gate ignores tags, spacing and case', () => {
  const sameWords = GOOD.replace(/<emphasis level="strong">/, '').replace('</emphasis>', '').replace(/  +/g, ' ').toUpperCase();
  assert.equal(scriptId(sameWords), scriptId(GOOD));
});

test('a script the critic rejected is refused while reviews remain, accepted once they are spent', () => {
  const rejected = { ...base, critic: { id: scriptId(GOOD), pass: false, notes: ['Accroche trop faible.'] } };
  assert.match(submissionReasons(rejected)[0]!, /Accroche trop faible/);
  assert.deepEqual(submissionReasons({ ...rejected, criticCalls: 3 }), []);
});

test('hard checks always run: competitor named, legal notice missing, wrong length', () => {
  const named = GOOD.replace('le supermarché d’à côté', 'mieux que Carrefour');
  assert.ok(submissionReasons({ ...base, ssml: named, critic: { ...base.critic, id: scriptId(named) }, criticCalls: 3 }).some((r) => /concurrente/.test(r)));
  const noLegal = GOOD.replace(LEGAL, '');
  assert.ok(submissionReasons({ ...base, ssml: noLegal, critic: { ...base.critic, id: scriptId(noLegal) } }).some((r) => /mention légale/.test(r)));
  assert.ok(submissionReasons({ ...base, format: 20 }).some((r) => /mots/.test(r)));
});

test('an angle already tried is refused, whatever its case or accents', () => {
  assert.match(submissionReasons({ ...base, triedAngles: ['LE GOUT D’ICI'] })[0]!, /déjà été essayé/);
});

test('a media plan must name known stations', () => {
  assert.ok(submissionReasons({ ...base, stations: ['radio-pirate'] }).some((r) => /Stations/.test(r)));
  assert.ok(submissionReasons({ ...base, stations: [] }).some((r) => /Stations/.test(r)));
});

test('budgets: refused once spent, never before', () => {
  assert.equal(budgetRefusal(2, 3, 'relectures'), null);
  assert.match(budgetRefusal(3, 3, 'relectures')!, /Budget de 3 relectures/);
});

test('token cap counts the agent and the critic', () => {
  const s = { inputTokens: 100, outputTokens: 50, criticInputTokens: 30, criticOutputTokens: 20 };
  assert.equal(overTokenCap(s, 200), false);
  assert.equal(overTokenCap({ ...s, criticOutputTokens: 21 }, 200), true);
});
