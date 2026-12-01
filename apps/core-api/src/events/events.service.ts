import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { Observable, Subject, filter } from 'rxjs';
import { redisConnection } from '../config/env.js';

/** SSE event names (specs/00-overview.md § 7). */
export type EventType =
  | 'demo.state'
  | 'chunk.ready'
  | 'transcript.words'
  | 'ad.opened'
  | 'ad.closed'
  | 'ad.analyzed'
  | 'alert.new_brand'
  | 'counter_ad.step'
  | 'counter_ad.ready'
  | 'agent.event'
  | 'watch.decision';

export type AppEvent = { type: EventType; sessionId: string; data: unknown };

const CHANNEL = 'audion:events';

/**
 * Events go through Redis pub/sub: the API and every worker publish, the API relays them
 * to the browsers over SSE. Nothing is stored: the front end reloads state over HTTP.
 */
@Injectable()
export class EventsService implements OnModuleDestroy {
  private readonly logger = new Logger(EventsService.name);
  private readonly pub: Redis;
  private sub?: Redis;
  private readonly subject = new Subject<AppEvent>();

  constructor(private readonly config: ConfigService) {
    this.pub = new Redis(redisConnection(config.getOrThrow<string>('REDIS_URL')));
  }

  emit(type: EventType, sessionId: string, data: unknown) {
    const event: AppEvent = { type, sessionId, data };
    this.pub
      .publish(CHANNEL, JSON.stringify(event, (_k, v: unknown) => (typeof v === 'bigint' ? Number(v) : v)))
      .catch((err: Error) => this.logger.warn(`event ${type} not published: ${err.message}`));
  }

  /** Events of one session (or all when sessionId is empty). Subscribes on first use. */
  stream(sessionId?: string): Observable<AppEvent> {
    if (!this.sub) {
      this.sub = new Redis(redisConnection(this.config.getOrThrow<string>('REDIS_URL')));
      void this.sub.subscribe(CHANNEL);
      this.sub.on('message', (_channel: string, message: string) => {
        try {
          this.subject.next(JSON.parse(message) as AppEvent);
        } catch {
          // ignore malformed messages
        }
      });
    }
    return this.subject.pipe(filter((e) => !sessionId || e.sessionId === sessionId));
  }

  async onModuleDestroy() {
    this.subject.complete();
    await Promise.allSettled([this.pub.quit(), this.sub?.quit()]);
  }
}
