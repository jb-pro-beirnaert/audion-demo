import { createHash } from 'node:crypto';
import { checkNotes, checkScript, normalise, ssmlText } from './checks';

// Guardrails of the riposte agent (specs/v8), pure and unit-tested: what the code enforces
// whatever the model decides.

/** Stations a media plan may name (ids of the stations table). */
export const STATIONS = ['nrj', 'rtl', 'skyrock', 'rmc', 'fun', 'europe1', 'franceinter'];

/** Identity of a script for the critic gate: its spoken text (tags, spacing and case ignored). */
export const scriptId = (ssml: string) =>
  createHash('sha256').update(normalise(ssmlText(ssml)).replace(/[^a-z0-9]+/g, ' ').trim()).digest('hex');

/** Refusal message when a per-run budget is spent, else null (then the caller counts the use). */
export function budgetRefusal(used: number, max: number, what: string) {
  return used >= max ? `Budget de ${max} ${what} atteint.` : null;
}

/** True when a run used more tokens than allowed (riposte + critic, input + output). */
export const overTokenCap = (s: { inputTokens: number; outputTokens: number; criticInputTokens: number; criticOutputTokens: number }, max: number) =>
  s.inputTokens + s.outputTokens + s.criticInputTokens + s.criticOutputTokens > max;

/**
 * Why a submission is refused (empty = accepted before voicing). Every hard check runs again;
 * the critic must have reviewed this exact script and validated it, unless the critic budget
 * is spent (then the best version may go to the human, like the pipeline's last attempt).
 */
export function submissionReasons(a: {
  ssml: string;
  angleTitle: string;
  triedAngles: string[];
  format: number;
  brand: string;
  competitor: string;
  requiredLegal: string | null;
  critic: { id: string; pass: boolean; notes: string[] } | null;
  criticCalls: number;
  maxCritic: number;
  stations: string[];
}) {
  const reasons: string[] = [];
  const tried = a.triedAngles.map((t) => normalise(t).trim());
  if (tried.includes(normalise(a.angleTitle).trim())) reasons.push(`L’angle « ${a.angleTitle} » a déjà été essayé : choisis-en un autre.`);
  const c = checkScript({ ssml: a.ssml, format: a.format, brand: a.brand, competitor: a.competitor, requiredLegal: a.requiredLegal });
  if (!c.ok) reasons.push(...checkNotes(c, a.brand, a.requiredLegal));
  const criticLeft = a.criticCalls < a.maxCritic;
  if (!a.critic || a.critic.id !== scriptId(a.ssml)) {
    if (criticLeft) reasons.push('Demande l’avis du critique sur ce texte exact avant de le soumettre.');
  } else if (!a.critic.pass && criticLeft) {
    reasons.push(`Le critique n’a pas validé ce texte : ${a.critic.notes.join(' ')}`);
  }
  if (!a.stations.length || a.stations.some((s) => !STATIONS.includes(s))) {
    reasons.push(`Stations inconnues dans le plan média (attendu : ${STATIONS.join(', ')}).`);
  }
  return reasons;
}
