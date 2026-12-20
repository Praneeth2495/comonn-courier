-- AlterTable
ALTER TABLE "SupportCall" ADD COLUMN     "resolvedByName" TEXT,
ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "resolutionNote" TEXT;
