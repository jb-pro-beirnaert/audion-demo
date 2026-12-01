-- AlterTable
ALTER TABLE "counter_ads" ADD COLUMN     "agentRunId" UUID,
ADD COLUMN     "mediaPlan" JSONB,
ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'pipeline';

-- CreateTable
CREATE TABLE "agent_runs" (
    "id" UUID NOT NULL,
    "sessionId" UUID,
    "agent" TEXT NOT NULL,
    "parentRunId" UUID,
    "subjectType" TEXT,
    "subjectId" TEXT,
    "attempt" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'running',
    "label" TEXT,
    "steps" INTEGER NOT NULL DEFAULT 0,
    "toolCalls" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "langfuseTraceId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_events" (
    "id" BIGSERIAL NOT NULL,
    "runId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "data" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_runs_sessionId_startedAt_idx" ON "agent_runs"("sessionId", "startedAt");

-- CreateIndex
CREATE INDEX "agent_runs_subjectType_subjectId_idx" ON "agent_runs"("subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "agent_events_runId_seq_idx" ON "agent_events"("runId", "seq");

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_events" ADD CONSTRAINT "agent_events_runId_fkey" FOREIGN KEY ("runId") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
