-- CreateEnum
CREATE TYPE "SessionMode" AS ENUM ('upload', 'recordings');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('pending', 'processing', 'done', 'failed');

-- CreateEnum
CREATE TYPE "AdStatus" AS ENUM ('open', 'closed');

-- CreateTable
CREATE TABLE "demo_sessions" (
    "id" UUID NOT NULL,
    "mode" "SessionMode" NOT NULL,
    "station" TEXT NOT NULL,
    "sourceName" TEXT NOT NULL,
    "audioPath" TEXT NOT NULL,
    "durationMs" INTEGER,
    "status" "SessionStatus" NOT NULL DEFAULT 'pending',
    "chunksTotal" INTEGER NOT NULL DEFAULT 0,
    "chunksDone" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "demo_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transcript_words" (
    "id" BIGSERIAL NOT NULL,
    "sessionId" UUID NOT NULL,
    "station" TEXT NOT NULL,
    "word" TEXT NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "chunkIndex" INTEGER NOT NULL,

    CONSTRAINT "transcript_words_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "detector_state" (
    "sessionId" UUID NOT NULL,
    "station" TEXT NOT NULL,
    "settledMs" INTEGER NOT NULL DEFAULT 0,
    "lastPassAt" TIMESTAMP(3),

    CONSTRAINT "detector_state_pkey" PRIMARY KEY ("sessionId","station")
);

-- CreateTable
CREATE TABLE "ads" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "station" TEXT NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "status" "AdStatus" NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "cues" TEXT[],
    "langfuseTraceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cost_events" (
    "id" BIGSERIAL NOT NULL,
    "sessionId" UUID,
    "service" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "units" DOUBLE PRECISION NOT NULL,
    "estimatedCostUsd" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cost_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "transcript_words_sessionId_station_startMs_idx" ON "transcript_words"("sessionId", "station", "startMs");

-- CreateIndex
CREATE INDEX "ads_sessionId_station_startMs_idx" ON "ads"("sessionId", "station", "startMs");

-- CreateIndex
CREATE INDEX "cost_events_sessionId_idx" ON "cost_events"("sessionId");

-- AddForeignKey
ALTER TABLE "transcript_words" ADD CONSTRAINT "transcript_words_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "detector_state" ADD CONSTRAINT "detector_state_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ads" ADD CONSTRAINT "ads_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_events" ADD CONSTRAINT "cost_events_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
