import { registerApiRoute } from '@mastra/core/server';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { CHAT_MODEL, chatAgent } from '../agents/chat-agent';
import { chatToolsets } from './mcp';

type Message = { role: 'user'; content: string } | { role: 'assistant'; content: string };

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** Readable labels of the tools for the front end. */
const LABELS: Record<string, string> = {
  search_ads: 'Recherche de pubs',
  share_of_voice: 'Part de voix',
  advertiser_history: 'Historique annonceur',
  ad_transcript: 'Transcription d’une pub',
  start_riposte: 'Lancement d’une riposte',
};

/**
 * V10: the chat's only action. It goes through core-api (never through the MCP server, which
 * stays read-only); core-api starts the riposte agent, and the spot waits for human approval.
 */
const startRiposteTool = (sessionId: string | null) =>
  createTool({
    id: 'start_riposte',
    description:
      'Starts a radio counter-ad (riposte) against the latest ad of a competitor, for the fictional advertiser of the demo. Only when the user explicitly asks to prepare a riposte or counter-ad. A human approves the spot afterwards.',
    inputSchema: z.object({
      competitor: z.string().describe('competitor brand as heard, e.g. Carrefour'),
      goal: z.enum(['counter_offer', 'differentiate', 'same_audience']).optional(),
      format: z.union([z.literal(20), z.literal(30)]).optional(),
    }),
    execute: async (args) => {
      const res = await fetch(`${process.env.CORE_API_URL ?? 'http://localhost:3000'}/agents/chat/ripostes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...args, sessionId }),
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) return { error: String(body.message ?? `HTTP ${res.status}`) };
      return body;
    },
  });

/**
 * POST /chat/stream (called by core-api only): runs the chat agent with the MCP tools and
 * streams simple SSE events: chat.tool_call, chat.tool_result, chat.token, chat.done, chat.error.
 */
export const chatRoute = registerApiRoute('/chat/stream', {
  method: 'POST',
  handler: async (c) => {
    const { messages, sessionId } = (await c.req.json()) as { messages: Message[]; sessionId?: string | null };
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(sse(event, data)));
        try {
          const toolsets = { ...(await chatToolsets()), actions: { start_riposte: startRiposteTool(sessionId ?? null) } };
          const out = await chatAgent.stream(messages, {
            toolsets,
            maxSteps: 8,
            tracingOptions: { tags: ['chat'] },
            // gpt-6-luna on /v1/chat/completions refuses function tools with reasoning enabled.
            providerOptions: { openai: { reasoningEffort: process.env.CHAT_REASONING_EFFORT || 'none' } },
          });
          let finishUsage: { inputTokens?: number; outputTokens?: number } | undefined;
          for await (const chunk of out.fullStream) {
            if (chunk.type === 'finish') {
              finishUsage = (chunk.payload as { output?: { usage?: typeof finishUsage } }).output?.usage;
            }
            if (chunk.type === 'text-delta') send('chat.token', { text: chunk.payload.text });
            else if (chunk.type === 'tool-call') {
              const name = chunk.payload.toolName.replace(/^audion_/, '');
              send('chat.tool_call', { id: chunk.payload.toolCallId, name, label: LABELS[name] ?? name, args: chunk.payload.args });
            } else if (chunk.type === 'tool-result') {
              const result = chunk.payload.result as { counterAdId?: string; adId?: string; sessionId?: string; competitor?: string; error?: string } | undefined;
              const riposte = chunk.payload.toolName === 'start_riposte' && result?.counterAdId ? result : undefined;
              send('chat.tool_result', { id: chunk.payload.toolCallId, isError: Boolean(chunk.payload.isError) || Boolean(result?.error && chunk.payload.toolName === 'start_riposte'), riposte });
            } else if (chunk.type === 'error') {
              send('chat.error', { message: String((chunk.payload as { error?: unknown }).error ?? 'error') });
            }
          }
          const streamed = await out.usage;
          const usage = streamed?.inputTokens ? streamed : (finishUsage ?? streamed);
          send('chat.done', {
            usage: { model: CHAT_MODEL.id, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 },
            traceId: out.traceId,
          });
        } catch (err) {
          send('chat.error', { message: (err as Error).message.slice(0, 300) });
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
  },
});
