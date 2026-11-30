import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type ClockState = { positionMs: number; speed: number; paused: boolean; atUnixMs: number };

export type IngestState = {
  sessionId?: string;
  mode?: string;
  state: 'idle' | 'preparing' | 'running' | 'paused' | 'finished';
  clock?: ClockState;
  stations?: {
    station: string;
    durationMs: number;
    chunks: number;
    emitted: number;
    finished: boolean;
    error?: string;
  }[];
};

export type IngestSource = { station: string; bucket: string; keys: string[]; streamUrl?: string };

/** HTTP client of Ingest's control API (Docker network only). */
@Injectable()
export class IngestClient {
  private readonly base: string;

  constructor(config: ConfigService) {
    this.base = config.getOrThrow<string>('INGEST_URL').replace(/\/$/, '');
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<IngestState> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as IngestState & { error?: string };
    if (!res.ok) throw new Error(`Ingest ${path}: ${json.error ?? `HTTP ${res.status}`}`);
    return json;
  }

  start(body: { sessionId: string; mode: string; speed: number; sources: IngestSource[]; maxDurationMs?: number }) {
    return this.call('POST', '/control/start', body);
  }
  pause() {
    return this.call('POST', '/control/pause');
  }
  resume() {
    return this.call('POST', '/control/resume');
  }
  speed(speed: number) {
    return this.call('POST', '/control/speed', { speed });
  }
  reset() {
    return this.call('POST', '/control/reset');
  }
  status() {
    return this.call('GET', '/status');
  }
}
