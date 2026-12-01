import { Mastra } from '@mastra/core/mastra';
import { LangfuseExporter } from '@mastra/langfuse';
import { LibSQLStore } from '@mastra/libsql';
import { Observability, SensitiveDataFilter } from '@mastra/observability';
import { adAnalyst } from './agents/ad-analyst';
import { copywriter, critic, riposteAgent, strategist } from './agents/counter-ad';
import { adDetector } from './agents/ad-detector';
import { chatAgent } from './agents/chat-agent';
import { chatRoute } from './chat/route';
import { adAnalysisWorkflow } from './workflows/ad-analysis';
import { adDetectionWorkflow } from './workflows/ad-detection';
import { counterAdWorkflow } from './workflows/counter-ad';
import { watchWorkflow } from './workflows/watch';
import { watchAgent } from './watch/watch';

// Traces go to Langfuse ("dev" project) when its keys are set; nowhere else.
const langfuse = process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY;

export const mastra = new Mastra({
  agents: { adDetector, adAnalyst, strategist, copywriter, critic, riposteAgent, watchAgent, chatAgent },
  workflows: { adDetectionWorkflow, adAnalysisWorkflow, counterAdWorkflow, watchWorkflow },
  // Workflow run state only (LibSQL file, in a Docker volume under Compose).
  storage: new LibSQLStore({
    id: 'mastra-storage',
    url: process.env.MASTRA_STORAGE_URL || 'file:./mastra.db',
  }),
  server: {
    host: process.env.MASTRA_HOST || 'localhost',
    port: Number(process.env.PORT ?? 4111),
    // Studio runs in the browser: it must call localhost, not the 0.0.0.0 bind address (browsers block it).
    studioHost: 'localhost',
    apiRoutes: [chatRoute],
  },
  observability: new Observability({
    configs: {
      default: {
        serviceName: 'audion-agents',
        exporters: langfuse
          ? [
              new LangfuseExporter({
                publicKey: process.env.LANGFUSE_PUBLIC_KEY!,
                secretKey: process.env.LANGFUSE_SECRET_KEY!,
                baseUrl: process.env.LANGFUSE_BASE_URL,
                environment: process.env.LANGFUSE_ENVIRONMENT || 'dev',
                realtime: true,
              }),
            ]
          : [],
        spanOutputProcessors: [new SensitiveDataFilter()],
      },
    },
  }),
});
