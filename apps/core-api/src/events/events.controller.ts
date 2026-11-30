import { Controller, Query, Sse, type MessageEvent } from '@nestjs/common';
import { interval, map, merge, type Observable } from 'rxjs';
import { EventsService } from './events.service.js';

/** Server-sent events to the front end: GET /events?sessionId=… */
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Sse()
  stream(@Query('sessionId') sessionId?: string): Observable<MessageEvent> {
    const events = this.events.stream(sessionId).pipe(
      map((e): MessageEvent => ({ type: e.type, data: { sessionId: e.sessionId, ...(e.data as object) } })),
    );
    // A comment-like ping every 15 s keeps proxies from closing an idle stream.
    const ping = interval(15_000).pipe(map((): MessageEvent => ({ type: 'ping', data: {} })));
    return merge(events, ping);
  }
}
