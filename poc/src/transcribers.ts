// Transcription providers behind one interface (V0, throwaway).
import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import { requireEnv } from "./env.ts";

export type Word = { word: string; startMs: number; endMs: number };
export type Segment = { text: string; startMs: number; endMs: number; noSpeechProb?: number };

export type Transcript = {
  provider: string;
  model: string;
  audioFile: string;
  text: string;
  words: Word[];
  segments: Segment[];
  audioSeconds: number;
  elapsedMs: number;
  estimatedCostUsd: number;
  brands?: string[];
  raw: unknown;
};

export type TranscribeOptions = { brands?: string[] };

export interface Transcriber {
  readonly name: string;
  transcribe(absPath: string, relPath: string, opts?: TranscribeOptions): Promise<Transcript>;
}

const ms = (s: number | null | undefined) => Math.round((s ?? 0) * 1000);

async function postForm(url: string, key: string, form: FormData): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form });
    if (res.ok) return res.json();
    const body = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      const retryAfter = Number(res.headers.get("retry-after")) || 30 * attempt;
      console.error(`  ${res.status}, retrying in ${retryAfter}s`);
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      continue;
    }
    throw new Error(`${url} → HTTP ${res.status}: ${body.slice(0, 500)}`);
  }
}

type WhisperLike = {
  text: string;
  duration?: number;
  words?: { word: string; start: number; end: number }[];
  segments?: { text: string; start: number; end: number; no_speech_prob?: number; words?: { word: string; start: number; end: number }[] }[];
  usage?: { prompt_audio_seconds?: number | null };
};

function normalise(raw: WhisperLike) {
  const words = raw.words ?? raw.segments?.flatMap((s) => s.words ?? []) ?? [];
  return {
    text: raw.text.trim(),
    words: words.map((w) => ({ word: w.word.trim(), startMs: ms(w.start), endMs: ms(w.end) })),
    segments: (raw.segments ?? []).map((s) => ({
      text: s.text.trim(),
      startMs: ms(s.start),
      endMs: ms(s.end),
      ...(s.no_speech_prob !== undefined ? { noSpeechProb: s.no_speech_prob } : {}),
    })),
  };
}

// Groq — Whisper large v3. Price: $0.111 per audio hour (Groq pricing page, estimate; free tier in V0).
export class GroqTranscriber implements Transcriber {
  readonly name = "groq";
  private key = requireEnv("GROQ_API_KEY");
  private model = requireEnv("GROQ_TRANSCRIPTION_MODEL");

  async transcribe(absPath: string, relPath: string): Promise<Transcript> {
    const form = new FormData();
    form.append("file", await openAsBlob(absPath), basename(absPath));
    form.append("model", this.model);
    form.append("language", "fr");
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "word");
    form.append("timestamp_granularities[]", "segment");
    const t0 = Date.now();
    const raw = (await postForm("https://api.groq.com/openai/v1/audio/transcriptions", this.key, form)) as WhisperLike;
    const audioSeconds = raw.duration ?? 0;
    return {
      provider: this.name, model: this.model, audioFile: relPath, ...normalise(raw),
      audioSeconds, elapsedMs: Date.now() - t0,
      estimatedCostUsd: (Math.max(audioSeconds, 10) / 3600) * 0.111,
      raw,
    };
  }
}

// Mistral — Voxtral. Price: $0.003 per audio minute (Mistral Voxtral Transcribe 2 announcement, estimate).
export class VoxtralTranscriber implements Transcriber {
  readonly name = "voxtral";
  private key = requireEnv("MISTRAL_API_KEY");
  private model = requireEnv("VOXTRAL_MODEL");

  async transcribe(absPath: string, relPath: string, opts: TranscribeOptions = {}): Promise<Transcript> {
    const form = new FormData();
    form.append("file", await openAsBlob(absPath), basename(absPath));
    form.append("model", this.model);
    form.append("timestamp_granularities", "word");
    // context_bias only takes single words (no whitespace or commas): split multi-word brands
    // ("Bouygues Telecom" → "Bouygues", "Telecom") and drop short filler words.
    const biasWords = new Set((opts.brands ?? []).flatMap((b) => b.split(/[\s,]+/)).filter((w) => w.length >= 3));
    for (const w of biasWords) form.append("context_bias", w);
    const t0 = Date.now();
    const raw = (await postForm("https://api.mistral.ai/v1/audio/transcriptions", this.key, form)) as WhisperLike;
    // With "word" granularity, Voxtral returns one segment per word: rebuild sentence-like
    // segments (split on . ? ! or a pause > 1 s) so the detector gets readable lines.
    const words = (raw.segments ?? []).map((s) => ({ word: s.text.trim(), startMs: ms(s.start), endMs: ms(s.end) })).filter((w) => w.word);
    const segments: Segment[] = [];
    for (const w of words) {
      const cur = segments.at(-1);
      const prevWord = cur?.text.split(" ").at(-1) ?? "";
      if (!cur || /[.?!]$/.test(prevWord) || w.startMs - cur.endMs > 1000) segments.push({ text: w.word, startMs: w.startMs, endMs: w.endMs });
      else {
        cur.text += ` ${w.word}`;
        cur.endMs = w.endMs;
      }
    }
    const n = { text: raw.text.trim(), words, segments };
    const audioSeconds = raw.usage?.prompt_audio_seconds ?? (n.segments.at(-1)?.endMs ?? 0) / 1000;
    return {
      provider: this.name, model: this.model, audioFile: relPath, ...n,
      audioSeconds, elapsedMs: Date.now() - t0,
      estimatedCostUsd: (audioSeconds / 60) * 0.003,
      ...(opts.brands?.length ? { brands: opts.brands } : {}),
      raw,
    };
  }
}

export function makeTranscriber(name: string): Transcriber {
  if (name === "groq") return new GroqTranscriber();
  if (name === "voxtral") return new VoxtralTranscriber();
  throw new Error(`Unknown provider "${name}" (expected groq or voxtral)`);
}
