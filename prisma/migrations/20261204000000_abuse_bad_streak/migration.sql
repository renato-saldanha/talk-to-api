-- AlterEnum
ALTER TYPE "Status" ADD VALUE 'abuse';

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN "badStreak" INTEGER NOT NULL DEFAULT 0;
