// Chat eval: for reference questions, the chat agent must call the right MCP tool with the
// right parameters. Needs the MCP server and core-api running (docker compose up).
//
// Usage (from apps/agents): npm run eval:chat   (MCP_URL defaults to http://localhost:8090/mcp)
import { chatAgent } from '../src/mastra/agents/chat-agent';
import { chatToolsets } from '../src/mastra/chat/mcp';
import { mastra } from '../src/mastra/index';
import { normalise, pool, sendToLangfuse } from './lib/langfuse';
import { saveResult } from './lib/results';

type Expect = { tool: string; args: Record<string, string> };
const CASES: { question: string; expect: Expect[] }[] = [
  { question: 'Quelles marques ont fait de la pub sur NRJ aujourd’hui ?', expect: [{ tool: 'search_ads', args: { station: 'nrj' } }] },
  { question: 'Quelle est la part de voix des opérateurs télécom ?', expect: [{ tool: 'share_of_voice', args: { sector: 'telecom' } }] },
  { question: 'Quelles offres Lidl a-t-il annoncées à la radio ?', expect: [{ tool: 'advertiser_history', args: { brand: 'lidl' } }] },
  {
    question: 'Which fast-food brands advertised on NRJ and Skyrock this week?',
    expect: [
      { tool: 'search_ads', args: { sector: 'fast_food', station: 'nrj' } },
      { tool: 'search_ads', args: { sector: 'fast_food', station: 'skyrock' } },
    ],
  },
  { question: 'Who dominates retail advertising on Skyrock?', expect: [{ tool: 'share_of_voice', args: { sector: 'retail', station: 'skyrock' } }] },
  { question: 'Quand Bouygues Telecom passe-t-il ses pubs, et sur quelles stations ?', expect: [{ tool: 'advertiser_history', args: { brand: 'bouygues' } }] },
  { question: 'Donne-moi le texte exact de la pub Orange.', expect: [{ tool: 'ad_transcript', args: {} }] },
];

type Call = { tool: string; args: Record<string, unknown> };

/** A call matches when it uses the tool and every expected argument (case/accent-insensitive "contains"). */
const matches = (call: Call, e: Expect) =>
  call.tool === e.tool &&
  Object.entries(e.args).every(([k, v]) => normalise(String(call.args[k] ?? '')).includes(normalise(v)));

const toolsets = await chatToolsets();
const results = await pool(CASES, 3, async (c) => {
  const res = await chatAgent.generate([{ role: 'user', content: c.question }], {
    toolsets,
    maxSteps: 8,
    providerOptions: { openai: { reasoningEffort: 'none' } },
    tracingOptions: { tags: ['eval', 'chat'] },
  });
  const calls: Call[] = (res.steps ?? []).flatMap((s) =>
    (s.toolCalls ?? []).map((t) => {
      const p = (t as { payload?: { toolName: string; args: Record<string, unknown> } }).payload;
      return { tool: (p?.toolName ?? '').replace(/^audion_/, ''), args: p?.args ?? {} };
    }),
  );
  // Fast-food on NRJ and Skyrock may also be one call without station: accept it.
  const ok = c.expect.every((e) => calls.some((call) => matches(call, e))) ||
    (c.expect.length > 1 && calls.some((call) => matches(call, { tool: c.expect[0]!.tool, args: { sector: c.expect[0]!.args.sector! } }) && !call.args.station));
  console.log(`${ok ? '✓' : '✗'} ${c.question}\n    ${calls.map((x) => `${x.tool}(${JSON.stringify(x.args)})`).join(' · ') || 'no tool call'}`);
  return ok;
});

const score = results.filter(Boolean).length / results.length;
console.log(`\nChat ${process.env.CHAT_MODEL || process.env.DETECTOR_MODEL} — right tool and parameters: ${(100 * score).toFixed(0)} % (${results.filter(Boolean).length}/${results.length})`);
const traceId = await sendToLangfuse('eval-chat', { model: process.env.CHAT_MODEL || process.env.DETECTOR_MODEL, questions: results.length }, { right_tool_rate: score });
saveResult('chat', { model: process.env.CHAT_MODEL || process.env.DETECTOR_MODEL, questions: results.length, scores: { right_tool_rate: score }, traceId });
await mastra.shutdown();
