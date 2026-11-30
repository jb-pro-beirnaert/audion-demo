// Automatic checks of a counter-ad script (pure, no AI): word count, brand mentions,
// legal notice, competitor not named or disparaged.

/** Speaking pace used to size the script: ~2.5 words per second (75 words for 30 s). */
export const WORDS_PER_SECOND = 2.5;

export const normalise = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ');

/** Plain text of an SSML document (what is actually read). */
export function ssmlText(ssml: string) {
  return ssml
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export const countWords = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

const occurrences = (haystack: string, needle: string) => {
  const n = normalise(needle).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) return 0;
  const h = ` ${normalise(haystack).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ')} `;
  return h.split(` ${n} `).length - 1;
};

/** Words that disparage a competitor (French), checked on top of the LLM judgement. */
const DISPARAGING = ['arnaque', 'nul ', 'nuls ', 'mediocre', 'pire', 'mauvais', 'moins bon', 'escroc', 'honteux'];

export type CheckResult = {
  words: number;
  wordRange: [number, number];
  wordCountOk: boolean;
  brandMentions: number;
  brandOk: boolean;
  legalOk: boolean;
  competitorNamed: boolean;
  disparaging: string[];
  ok: boolean;
};

export function checkScript(args: {
  ssml: string;
  format: number;
  brand: string;
  competitor: string;
  requiredLegal: string | null;
}): CheckResult {
  const text = ssmlText(args.ssml);
  const words = countWords(text);
  const target = args.format * WORDS_PER_SECOND;
  const wordRange: [number, number] = [Math.round(target * 0.8), Math.round(target * 1.1)];
  const brandMentions = occurrences(text, args.brand);
  const legalOk = !args.requiredLegal || normalise(text).includes(normalise(args.requiredLegal).replace(/[.\s]+$/, ''));
  const competitorNamed = occurrences(text, args.competitor) > 0;
  const lower = ` ${normalise(text)} `;
  const disparaging = DISPARAGING.filter((w) => lower.includes(` ${w}`));
  const wordCountOk = words >= wordRange[0] && words <= wordRange[1];
  const brandOk = brandMentions >= 2;
  return {
    words,
    wordRange,
    wordCountOk,
    brandMentions,
    brandOk,
    legalOk,
    competitorNamed,
    disparaging,
    ok: wordCountOk && brandOk && legalOk && !competitorNamed && disparaging.length === 0,
  };
}

/** Rewrite notes for the copywriter from the failed checks (French, like the script). */
export function checkNotes(c: CheckResult, brand: string, requiredLegal: string | null) {
  const notes: string[] = [];
  if (!c.wordCountOk) notes.push(`Le texte fait ${c.words} mots : vise entre ${c.wordRange[0]} et ${c.wordRange[1]} mots.`);
  if (!c.brandOk) notes.push(`Cite la marque « ${brand} » au moins deux fois (actuellement ${c.brandMentions}).`);
  if (!c.legalOk && requiredLegal) notes.push(`Ajoute la mention légale exacte : « ${requiredLegal} ».`);
  if (c.competitorNamed) notes.push('Ne cite pas la marque concurrente.');
  if (c.disparaging.length) notes.push(`Retire les termes dénigrants : ${c.disparaging.join(', ')}.`);
  return notes;
}
