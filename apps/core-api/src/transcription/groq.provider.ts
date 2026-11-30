import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import { Logger } from '@nestjs/common';
import type {
  TranscribedWord,
  TranscriptionProvider,
  TranscriptionResult,
} from './transcription.types.js';

const ENDPOINT = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MAX_ATTEMPTS = 5;

type WhisperResponse = {
  duration?: number;
  words?: { word: string; start: number; end: number }[];
};

const ms = (s: number | null | undefined) => Math.round((s ?? 0) * 1000);

/**
 * Groq Whisper (alternative to Voxtral, selected by TRANSCRIPTION_PROVIDER=groq).
 * Faster and cheaper, but word timings are less reliable over music (poc/RESULTS.md § 3).
 */
export class GroqProvider implements TranscriptionProvider {
  readonly name = 'groq';
  private readonly logger = new Logger(GroqProvider.name);

  constructor(
    private readonly apiKey: string,
    readonly model: string,
  ) {}

  async transcribe(filePath: string): Promise<TranscriptionResult> {
    for (let attempt = 1; ; attempt++) {
      const form = new FormData();
      form.append('file', await openAsBlob(filePath), basename(filePath));
      form.append('model', this.model);
      form.append('language', 'fr');
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
      });
      if (res.ok) return this.normalise((await res.json()) as WhisperResponse);
      const body = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_ATTEMPTS) {
        const wait = Number(res.headers.get('retry-after')) || 5 * attempt;
        this.logger.warn(`Groq HTTP ${res.status}, retry in ${wait}s`);
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      throw new Error(`Groq HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
  }

  private normalise(raw: WhisperResponse): TranscriptionResult {
    const words: TranscribedWord[] = (raw.words ?? [])
      .map((w) => ({ word: w.word.trim(), startMs: ms(w.start), endMs: ms(w.end) }))
      .filter((w) => w.word.length > 0);
    return {
      words,
      // Groq bills at least 10 s per request.
      audioSeconds: Math.max(raw.duration ?? (words.at(-1)?.endMs ?? 0) / 1000, 10),
      provider: this.name,
      model: this.model,
    };
  }
}
