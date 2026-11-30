import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const PAGE = 100;
const DELETE_BATCH = 1000;

/** Langfuse public API, for the reset: traces are tagged `session:<id>` by the agents. */
@Injectable()
export class LangfuseService {
  private readonly logger = new Logger(LangfuseService.name);

  constructor(private readonly config: ConfigService) {}

  private auth() {
    const pk = this.config.get<string>('LANGFUSE_PUBLIC_KEY');
    const sk = this.config.get<string>('LANGFUSE_SECRET_KEY');
    return pk && sk ? `Basic ${Buffer.from(`${pk}:${sk}`).toString('base64')}` : null;
  }

  private get base() {
    return this.config.get<string>('LANGFUSE_BASE_URL') ?? 'https://cloud.langfuse.com';
  }

  /**
   * Deletes every trace of the sessions (API, batches of 1,000). Langfuse Cloud removed the v3
   * GET /api/public/traces on 2026-11-16: traces are found through GET /api/public/v2/observations,
   * filtered by sessionId (Mastra sends the session id as Langfuse's sessionId), grouped by
   * traceId. Deleting needs an API key with the "traces:delete" permission.
   */
  async deleteSessionTraces(sessions: { id: string; from: Date }[]) {
    const auth = this.auth();
    if (!auth || sessions.length === 0) return 0;
    const ids = new Set<string>();
    const to = new Date(Date.now() + 60_000).toISOString();
    for (const s of sessions) {
      let cursor: string | undefined;
      for (let page = 0; page < 200; page++) {
        const qs = new URLSearchParams({
          fields: 'core',
          sessionId: s.id,
          fromStartTime: new Date(s.from.getTime() - 60_000).toISOString(),
          toStartTime: to,
          limit: String(PAGE),
          ...(cursor ? { cursor } : {}),
        });
        const res = await fetch(`${this.base}/api/public/v2/observations?${qs}`, { headers: { Authorization: auth } });
        if (!res.ok) {
          this.logger.warn(`Langfuse observations of ${s.id} not listed: HTTP ${res.status}`);
          break;
        }
        const body = (await res.json()) as { data: { traceId: string }[]; meta?: { cursor?: string | null } };
        for (const o of body.data) ids.add(o.traceId);
        cursor = body.meta?.cursor ?? undefined;
        if (!cursor || body.data.length === 0) break;
      }
    }
    const list = [...ids];
    let deleted = 0;
    for (let i = 0; i < list.length; i += DELETE_BATCH) {
      const res = await fetch(`${this.base}/api/public/traces`, {
        method: 'DELETE',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ traceIds: list.slice(i, i + DELETE_BATCH) }),
      });
      if (res.status === 403) {
        this.logger.warn('Langfuse traces not deleted: the API key lacks the "traces:delete" permission');
        return 0;
      }
      if (!res.ok) this.logger.warn(`Langfuse delete: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      else deleted += Math.min(DELETE_BATCH, list.length - i);
    }
    return deleted;
  }
}
