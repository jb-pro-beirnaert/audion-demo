import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

// Estimated prices (USD). Sources noted in poc/RESULTS.md; to confirm on the providers' pricing pages.
const AUDIO_USD_PER_SECOND: Record<string, number> = {
  voxtral: 0.003 / 60,
  groq: 0.111 / 3600,
};
/** USD per 1M tokens: [input, output]. */
const TOKEN_USD_PER_MILLION: Record<string, [number, number]> = {
  'gpt-6-luna': [0.1, 0.5],
};

/** Records the usage of every external call in cost_events. */
@Injectable()
export class CostsService {
  constructor(private readonly prisma: PrismaService) {}

  async recordTranscription(
    sessionId: string,
    provider: string,
    model: string,
    audioSeconds: number,
    latencyMs?: number,
  ) {
    await this.prisma.costEvent.create({
      data: {
        sessionId,
        service: 'transcription',
        provider,
        model,
        unit: 'audio_seconds',
        units: audioSeconds,
        estimatedCostUsd: audioSeconds * (AUDIO_USD_PER_SECOND[provider] ?? 0),
        latencyMs: latencyMs === undefined ? null : Math.round(latencyMs),
      },
    });
  }

  recordDetection(sessionId: string, model: string, inputTokens: number, outputTokens: number, latencyMs?: number) {
    return this.recordTokens('detection', sessionId, model, inputTokens, outputTokens, latencyMs);
  }

  /** LLM usage of any agent: service = detection | analysis | counter_ad | chat. */
  async recordTokens(
    service: string,
    sessionId: string | null,
    model: string,
    inputTokens: number,
    outputTokens: number,
    latencyMs?: number,
  ) {
    // "openai/gpt-6-luna" → provider "openai", model "gpt-6-luna"
    const [provider, name] = model.includes('/')
      ? [model.slice(0, model.indexOf('/')), model.slice(model.indexOf('/') + 1)]
      : ['unknown', model];
    const [pin, pout] = TOKEN_USD_PER_MILLION[name] ?? [0, 0];
    const usd = (inputTokens * pin + outputTokens * pout) / 1e6;
    await this.prisma.costEvent.createMany({
      data: [
        {
          sessionId,
          service,
          provider,
          model: name,
          unit: 'input_tokens',
          units: inputTokens,
          estimatedCostUsd: (inputTokens * pin) / 1e6,
          latencyMs: latencyMs === undefined ? null : Math.round(latencyMs),
        },
        {
          sessionId,
          service,
          provider,
          model: name,
          unit: 'output_tokens',
          units: outputTokens,
          estimatedCostUsd: (outputTokens * pout) / 1e6,
        },
      ],
    });
    return usd;
  }

  /** Text-to-speech, billed per character (Google Neural2: ~$16 per million; espeak: free). */
  async recordTts(sessionId: string | null, model: string, characters: number) {
    const [provider, voice] = model.includes('/') ? [model.slice(0, model.indexOf('/')), model.slice(model.indexOf('/') + 1)] : [model, model];
    const usdPerMillion = provider === 'google' ? (/wavenet/i.test(voice) ? 4 : 16) : 0;
    const usd = (characters * usdPerMillion) / 1e6;
    await this.prisma.costEvent.create({
      data: {
        sessionId,
        service: 'tts',
        provider,
        model: voice,
        unit: 'characters',
        units: characters,
        estimatedCostUsd: usd,
      },
    });
    return usd;
  }

  async totalForSession(sessionId: string) {
    const r = await this.prisma.costEvent.aggregate({
      where: { sessionId },
      _sum: { estimatedCostUsd: true },
    });
    return r._sum.estimatedCostUsd ?? 0;
  }
}
