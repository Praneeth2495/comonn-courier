-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE 'UPI_PENDING';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "referenceId" TEXT,
ADD COLUMN     "attachmentName" TEXT,
ADD COLUMN     "attachmentMime" TEXT,
ADD COLUMN     "attachmentData" BYTEA;
