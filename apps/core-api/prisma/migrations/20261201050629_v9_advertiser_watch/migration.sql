-- AlterTable
ALTER TABLE "counter_ads" ADD COLUMN     "trigger" TEXT NOT NULL DEFAULT 'user';

-- AlterTable
ALTER TABLE "demo_sessions" ADD COLUMN     "autopilot" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "personaBrandId" UUID;

-- CreateTable
CREATE TABLE "watch_decisions" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "adId" UUID NOT NULL,
    "personaBrandId" UUID NOT NULL,
    "competitor" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'thinking',
    "decision" TEXT,
    "source" TEXT NOT NULL DEFAULT 'agent',
    "justification" TEXT,
    "goal" TEXT,
    "format" INTEGER,
    "counterAdId" UUID,
    "agentRunId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "watch_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "watch_decisions_sessionId_createdAt_idx" ON "watch_decisions"("sessionId", "createdAt");

-- AddForeignKey
ALTER TABLE "demo_sessions" ADD CONSTRAINT "demo_sessions_personaBrandId_fkey" FOREIGN KEY ("personaBrandId") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watch_decisions" ADD CONSTRAINT "watch_decisions_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written: watchlists of the fictional advertisers (V9 personas, from the ads tracked on
-- 2026-11-30 on NRJ, RTL and Skyrock). Panier Volta is the default persona.
UPDATE "brands" SET "profile" = COALESCE("profile", '{}'::jsonb) || jsonb_build_object('watch', jsonb_build_object(
  'sectors', jsonb_build_array('retail'),
  'brands', jsonb_build_array('Carrefour', 'E.Leclerc', 'Lidl', 'Intermarché'),
  'default', true))
WHERE "fictional" = true AND "name" = 'Panier Volta';
UPDATE "brands" SET "profile" = COALESCE("profile", '{}'::jsonb) || jsonb_build_object('watch', jsonb_build_object(
  'sectors', jsonb_build_array('telecom'),
  'brands', jsonb_build_array('Bouygues Telecom', 'SFR', 'Orange')))
WHERE "fictional" = true AND "name" = 'Nébula Mobile';
