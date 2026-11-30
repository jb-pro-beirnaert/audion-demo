-- AlterTable
ALTER TABLE "station_jingles" ADD COLUMN     "airedAts" TIMESTAMP(3)[];


-- Hand-written: candidates learnt before this column counted replays as new breaks; start over.
DELETE FROM "station_jingles";
