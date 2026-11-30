import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import { Logger } from '@nestjs/common';
import type {
  TranscribedWord,
  TranscriptionProvider,
  TranscriptionResult,
} from './transcription.types.js';

const ENDPOINT = 'https://api.mistral.ai/v1/audio/transcriptions';
const MAX_ATTEMPTS = 5;

type VoxtralResponse = {
  text: string;
  words?: { word: string; start: number; end: number }[];
  // With word granularity, Voxtral returns one segment per word (see poc/RESULTS.md § 7).
  segments?: { text: string; start: number; end: number }[];
  usage?: { prompt_audio_seconds?: number | null };
};

const ms = (s: number | null | undefined) => Math.round((s ?? 0) * 1000);

/** Mistral Voxtral, called with plain fetch as validated in V0. */
export class VoxtralProvider implements TranscriptionProvider {
  readonly name = 'voxtral';
  private readonly logger = new Logger(VoxtralProvider.name);

  constructor(
    private readonly apiKey: string,
    readonly model: string,
  ) {}

  async transcribe(filePath: string): Promise<TranscriptionResult> {
    for (let attempt = 1; ; attempt++) {
      const form = new FormData();
      form.append('file', await openAsBlob(filePath), basename(filePath));
      form.append('model', this.model);
      // No `language` field: as in V0, Voxtral detects French itself (word timestamps
      // were validated without it).
      form.append('timestamp_granularities', 'word');
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
      });
      if (res.ok) return this.normalise((await res.json()) as VoxtralResponse);
      const body = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_ATTEMPTS) {
        const wait = Number(res.headers.get('retry-after')) || 5 * attempt;
        this.logger.warn(`Voxtral HTTP ${res.status}, retry in ${wait}s`);
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      throw new Error(`Voxtral HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
  }

  private normalise(raw: VoxtralResponse): TranscriptionResult {
    const source =
      raw.words?.map((w) => ({ text: w.word, start: w.start, end: w.end })) ??
      raw.segments ??
      [];
    const words: TranscribedWord[] = source
      .map((w) => ({ word: w.text.trim(), startMs: ms(w.start), endMs: ms(w.end) }))
      .filter((w) => w.word.length > 0);
    return {
      words,
      audioSeconds: raw.usage?.prompt_audio_seconds ?? (words.at(-1)?.endMs ?? 0) / 1000,
      provider: this.name,
      model: this.model,
    };
  }
}
