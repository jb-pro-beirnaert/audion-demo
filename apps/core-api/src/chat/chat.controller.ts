import { BadRequestException, Body, Controller, Logger, Post, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { AgentRunsService } from '../agent-runs/agent-runs.service.js';
import { CostsService } from '../costs/costs.service.js';
import { QuotaService } from '../quota/quota.service.js';

type ChatMessage = { role: 'user' | 'assistant'; content: string };

const MAX_MESSAGES = 20;
const MAX_CHARS = 4000;

/**
 * POST /chat (specs/v5): forwards the conversation to the Mastra chat agent and streams its
 * answer back as server-sent events: chat.tool_call, chat.token, chat.done (or chat.error).
 */
@Controller('chat')
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly costs: CostsService,
    private readonly quota: QuotaService,
    private readonly agentRuns: AgentRunsService,
  ) {}

  @Post()
  async chat(@Body() body: { messages?: ChatMessage[]; sessionId?: string }, @Res() res: Response) {
    const messages = (body?.messages ?? [])
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-MAX_MESSAGES)
      .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
    if (messages.at(-1)?.role !== 'user') throw new BadRequestException('The last message must be a question from the user');
    await this.quota.consume('chat');
    const sessionId = /^[0-9a-f-]{36}$/.test(body?.sessionId ?? '') ? body.sessionId! : null;

    const upstream = await fetch(`${this.config.getOrThrow<string>('AGENTS_URL')}/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // V10: the session the user is looking at (chat runs are shown in its control room; a
      // riposte asked from the chat answers for its persona).
      body: JSON.stringify({ messages, sessionId }),
    }).catch((err: Error) => err);

    res.status(200).setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    if (upstream instanceof Error || !upstream.ok || !upstream.body) {
      const why = upstream instanceof Error ? upstream.message : `HTTP ${upstream.status}`;
      res.write(`event: chat.error\ndata: ${JSON.stringify({ message: `Chat agent unavailable: ${why}` })}\n\n`);
      return res.end();
    }

    // Relay as is, and read the final usage on the way to record the cost.
    const decoder = new TextDecoder();
    let buffer = '';
    let toolCalls = 0;
    for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) {
      res.write(chunk);
      buffer += decoder.decode(chunk, { stream: true });
      let i: number;
      while ((i = buffer.indexOf('\n\n')) >= 0) {
        const event = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (event.startsWith('event: chat.tool_call')) toolCalls++;
        if (!event.startsWith('event: chat.done')) continue;
        try {
          const data = JSON.parse(event.slice(event.indexOf('data: ') + 6)) as {
            usage?: { model: string; inputTokens: number; outputTokens: number };
          };
          if (data.usage) await this.costs.recordTokens('chat', null, data.usage.model, data.usage.inputTokens, data.usage.outputTokens);
          void this.agentRuns.recordCompleted({
            agent: 'chat',
            sessionId,
            subject: { type: 'chat', id: 'chat' },
            label: toolCalls ? `Réponse avec ${toolCalls} outil${toolCalls > 1 ? 's' : ''}` : 'Réponse',
            data: { toolCalls },
            usage: data.usage,
          });
        } catch (err) {
          this.logger.warn(`chat usage not recorded: ${(err as Error).message}`);
        }
      }
    }
    res.end();
  }
}
