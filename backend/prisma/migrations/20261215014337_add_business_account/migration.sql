-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isBusinessAccount" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "gstNumber" TEXT;
