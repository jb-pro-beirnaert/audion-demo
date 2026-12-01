import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import type { AgentRun, RunUsage } from './agent-events';

// Tools whose every use is shown live (specs/v8): the agent's "why" note, the call, and a
// one-line result, paired by a call number; errors go back to the agent instead of failing it.

export type ToolDef<S extends z.ZodRawShape> = {
  id: string;
  description: string;
  input: S;
  /** French label of the call ("Je regarde où passe Carrefour"). */
  call: (args: z.infer<z.ZodObject<S>>) => string;
  /** Extra data shown with the call (e.g. the draft being checked). */
  callData?: (args: z.infer<z.ZodObject<S>>) => Record<string, unknown>;
  kind?: 'tool_call' | 'handoff';
  /** Research tools return the same data every time: calling them again is refused. */
  once?: boolean;
  execute: (args: z.infer<z.ZodObject<S>>) => Promise<{ result: unknown; summary: string; data?: Record<string, unknown> }>;
};

/**
 * A factory of reported tools for one run. `takeUsage` hands the model usage gathered since
 * the last event, so core-api costs it with the next event.
 */
export function reportedTools(run: AgentRun, takeUsage: () => RunUsage[]) {
  let calls = 0;
  const used = new Map<string, number>();
  const make = <S extends z.ZodRawShape>(def: ToolDef<S>) =>
    createTool({
      id: def.id,
      description: def.description,
      inputSchema: z.object({
        why: z.string().describe('one short French sentence: what you do now and why (shown live to the user)'),
        ...def.input,
      }),
      // Validated by inputSchema: `why` plus the tool's own fields.
      execute: async (raw: unknown) => {
        const args = raw as { why: string } & z.infer<z.ZodObject<S>>;
        // `call` pairs a note, its tool call and its result (the model may call tools in parallel).
        const call = ++calls;
        const uses = (used.get(def.id) ?? 0) + 1;
        used.set(def.id, uses);
        void run.emit('note', args.why.slice(0, 280), { call }, takeUsage());
        void run.emit(def.kind ?? 'tool_call', def.call(args), { tool: def.id, call, ...(def.callData?.(args) ?? {}) });
        try {
          if (def.once && uses > 1) {
            const refused = 'Déjà consulté : ce résultat ne change pas, utilise celui que tu as et avance.';
            void run.emit('tool_result', refused, { tool: def.id, call, error: true });
            return { refused };
          }
          const out = await def.execute(args);
          void run.emit('tool_result', out.summary, { tool: def.id, call, ...(out.data ?? {}) }, takeUsage());
          return out.result;
        } catch (err) {
          const message = (err as Error).message.slice(0, 300);
          void run.emit('tool_result', `Erreur : ${message}`, { tool: def.id, call, error: true });
          return { error: message };
        }
      },
    });
  return { tool: make, calls: () => calls };
}

/** GET on core-api's read API (the one behind the MCP server: read-only, token-protected). */
export async function readCore<T>(path: string): Promise<T> {
  const res = await fetch(`${process.env.CORE_API_URL ?? 'http://localhost:3000'}/read${path}`, {
    headers: { 'x-read-token': process.env.READ_API_TOKEN ?? '' },
  });
  if (!res.ok) throw new Error(`read API ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}
