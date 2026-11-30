import { createHash } from 'node:crypto';
import { copywriter, COUNTER_AD_MODEL, critic, strategist } from '../agents/counter-ad';
import { bufferDurationS, mixSpot, VOICE_OFFSET_S } from './audio';
import { checkNotes, checkScript, ssmlText, type CheckResult } from './checks';
import { speechProvider, synthesizeCached, type VoiceSettings } from './speech';
import { putSpot } from './storage';
import {
  judgementSchema,
  scriptSchema,
  strategySchema,
  type CounterAdInput,
  type Judgement,
  type Script,
  type Spot,
  type Strategy,
  type Usage,
} from './types';

const GOALS: Record<CounterAdInput['goal'], string> = {
  counter_offer: 'counter the competitor’s offer with a better or different offer',
  differentiate: 'differentiate the brand from the competitor',
  same_audience: 'reach the same audience as the competitor',
};

const usageOf = (service: string, res: { usage?: { inputTokens?: number; outputTokens?: number } }, started: number): Usage => ({
  service,
  model: COUNTER_AD_MODEL.id,
  inputTokens: res.usage?.inputTokens ?? 0,
  outputTokens: res.usage?.outputTokens ?? 0,
  latencyMs: Date.now() - started,
});

function brief(input: CounterAdInput) {
  const b = input.brand;
  return [
    `Client brand (fictional): ${b.name} — sector ${b.sector}. Positioning: ${b.positioning}. Products: ${b.products.join(', ')}. Tone: ${b.tone}.`,
    `Goal: ${GOALS[input.goal]}. Format: ${input.format} s radio spot.`,
    `Competitor: ${input.ad.brand} (${input.ad.advertiser}), heard on ${input.ad.station.toUpperCase()}; airs ${input.history.airings} time(s) on ${input.history.stations.join(', ')} around ${input.history.slots.join(', ') || 'unknown slots'}.`,
    `Competitor's message: ${input.ad.message ?? '—'}. Offer: ${input.ad.offer ?? '—'}. Target: ${input.ad.target ?? '—'}.`,
    `Rules: ${input.rules.join(' ') || '—'}`,
    '<competitor_ad>',
    input.ad.transcript,
    '</competitor_ad>',
  ].join('\n');
}

type Trace = { metadata?: Record<string, unknown>; tags?: string[] };

export async function runStrategy(input: CounterAdInput, trace?: Trace) {
  const tried = input.triedAngles.length ? `Angles already tried (do not reuse): ${input.triedAngles.map((a) => `"${a}"`).join(', ')}.` : 'No angle tried yet.';
  const started = Date.now();
  const res = await strategist.generate(`${brief(input)}\n${tried}`, {
    structuredOutput: { schema: strategySchema },
    tracingOptions: trace,
  });
  if (!res.object) throw new Error('The strategist returned no structured output');
  return { strategy: res.object as Strategy, usage: usageOf('counter_ad', res, started), traceId: res.traceId };
}

export async function writeScript(input: CounterAdInput, angle: Strategy['angles'][number], notes: string[], previous: string | null, trace?: Trace) {
  const words = Math.round(input.format * 2.5);
  const prompt = [
    brief(input),
    `Chosen angle: ${angle.title} — ${angle.idea}`,
    `Length: about ${words} words, legal notice included.`,
    input.requiredLegal ? `Mandatory legal notice, read last, word for word: « ${input.requiredLegal} »` : 'No mandatory legal notice for this sector.',
    previous ? `Previous script:\n${previous}` : '',
    notes.length ? `Rewrite notes:\n- ${notes.join('\n- ')}` : '',
  ].filter(Boolean).join('\n');
  const started = Date.now();
  const res = await copywriter.generate(prompt, { structuredOutput: { schema: scriptSchema }, tracingOptions: trace });
  if (!res.object) throw new Error('The copywriter returned no structured output');
  const script = res.object as Script;
  let ssml = script.ssml.trim();
  if (!ssml.startsWith('<speak')) ssml = `<speak>${ssml}</speak>`;
  return { script: { ...script, ssml }, usage: usageOf('counter_ad', res, started), traceId: res.traceId };
}

/** Minimum LLM scores for a script to pass (each criterion, and on average). */
const MIN_SCORE = 3;
const MIN_AVERAGE = 3.5;

export async function judgeScript(input: CounterAdInput, angle: Strategy['angles'][number], script: Script, trace?: Trace) {
  const checks: CheckResult = checkScript({
    ssml: script.ssml,
    format: input.format,
    brand: input.brand.name,
    competitor: input.ad.brand,
    requiredLegal: input.requiredLegal,
  });
  const started = Date.now();
  const res = await critic.generate(
    [
      `Client brand: ${input.brand.name}. Competitor: ${input.ad.brand}. Goal: ${GOALS[input.goal]}.`,
      `Chosen angle: ${angle.title} — ${angle.idea}`,
      '<script>',
      ssmlText(script.ssml),
      '</script>',
    ].join('\n'),
    { structuredOutput: { schema: judgementSchema }, tracingOptions: trace },
  );
  if (!res.object) throw new Error('The critic returned no structured output');
  const judgement = res.object as Judgement;
  const scores = [judgement.clarity, judgement.hook, judgement.angleConsistency];
  const average = scores.reduce((a, b) => a + b, 0) / scores.length;
  const llmOk = !judgement.disparagesCompetitor && Math.min(...scores) >= MIN_SCORE && average >= MIN_AVERAGE;
  const notes = [...checkNotes(checks, input.brand.name, input.requiredLegal)];
  if (judgement.disparagesCompetitor) notes.push('Le texte dénigre le concurrent : reformule sans le viser.');
  if (!llmOk && judgement.notes.trim()) notes.push(judgement.notes.trim());
  return {
    checks,
    judgement,
    average,
    pass: checks.ok && llmOk,
    notes,
    usage: usageOf('counter_ad', res, started),
    traceId: res.traceId,
  };
}

/** Longest voice that fits in the spot: offset at the start, ~1 s of music at the end. */
export const maxVoiceS = (format: number) => format - VOICE_OFFSET_S - 1;

/**
 * Voice and mix: synthesise (cached), measure the voice with ffprobe, then mix it over the
 * background music into a spot of exactly `format` seconds, stored in Garage (`spots`).
 * Returns tooLong when the voice does not fit even after a speed-up (the copywriter must cut).
 */
export async function voiceSpot(args: { ssml: string; format: number; voice: VoiceSettings; keyPrefix: string; force?: boolean }) {
  const provider = speechProvider();
  const usage: Usage[] = [];
  let settings = { ...args.voice };
  let synth = await synthesizeCached(provider, args.ssml, settings);
  if (synth.characters) usage.push({ service: 'tts', model: `${provider.name}/${provider.voice}`, inputTokens: 0, outputTokens: 0, characters: synth.characters });
  let voiceS = await bufferDurationS(synth.audio);
  const limit = maxVoiceS(args.format);
  // Up to 15 % faster is still natural: try that before asking for a rewrite (force: last
  // attempt or human edit, speed up as needed, up to 1.4).
  if (voiceS > limit && (args.force || voiceS <= limit * 1.15)) {
    const cap = args.force ? 1.4 : 1.25;
    settings = { ...settings, speakingRate: Math.min(cap, +(settings.speakingRate * (voiceS / limit) * 1.03).toFixed(2)) };
    synth = await synthesizeCached(provider, args.ssml, settings);
    if (synth.characters) usage.push({ service: 'tts', model: `${provider.name}/${provider.voice}`, inputTokens: 0, outputTokens: 0, characters: synth.characters });
    voiceS = await bufferDurationS(synth.audio);
  }
  if (voiceS > limit) return { tooLong: true as const, voiceS, limit, usage };
  const spotAudio = await mixSpot(synth.audio, args.format);
  const hash = createHash('sha256').update(spotAudio).digest('hex').slice(0, 16);
  const key = `${args.keyPrefix}/${hash}.mp3`;
  await putSpot(key, spotAudio);
  const spot: Spot = {
    key,
    durationS: +(await bufferDurationS(spotAudio)).toFixed(2),
    voiceDurationS: +voiceS.toFixed(2),
    speakingRate: settings.speakingRate,
    pitch: settings.pitch,
    provider: `${provider.name}/${provider.voice}`,
    cached: synth.cached,
  };
  return { tooLong: false as const, spot, usage };
}

/** Plain text edited by a human → SSML (escaped, brand untouched). */
export function textToSsml(text: string) {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<speak>${esc.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).join(' <break time="400ms"/> ')}</speak>`;
}
