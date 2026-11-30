-- AlterTable
ALTER TABLE "ads" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'detector';

-- AlterTable
ALTER TABLE "chunks" ADD COLUMN     "metadataTitle" TEXT,
ADD COLUMN     "transcriptionSkipped" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ad_fingerprints" (
    "id" UUID NOT NULL,
    "brandId" UUID NOT NULL,
    "sourceAdId" UUID,
    "durationMs" INTEGER NOT NULL,
    "fingerprint" INTEGER[],
    "matches" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_fingerprints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "station_jingles" (
    "id" UUID NOT NULL,
    "station" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fingerprint" INTEGER[],
    "hits" INTEGER NOT NULL DEFAULT 1,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "station_jingles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audio_cues" (
    "id" BIGSERIAL NOT NULL,
    "sessionId" UUID NOT NULL,
    "station" TEXT NOT NULL,
    "positionMs" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audio_cues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_quota" (
    "day" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "usage_quota_pkey" PRIMARY KEY ("day","kind")
);

-- CreateIndex
CREATE INDEX "ad_fingerprints_brandId_idx" ON "ad_fingerprints"("brandId");

-- CreateIndex
CREATE INDEX "station_jingles_station_kind_idx" ON "station_jingles"("station", "kind");

-- CreateIndex
CREATE INDEX "audio_cues_sessionId_station_positionMs_idx" ON "audio_cues"("sessionId", "station", "positionMs");

-- CreateIndex
CREATE UNIQUE INDEX "audio_cues_sessionId_station_positionMs_kind_key" ON "audio_cues"("sessionId", "station", "positionMs", "kind");

