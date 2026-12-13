-- DropForeignKey
ALTER TABLE "PartyInvoice" DROP CONSTRAINT "PartyInvoice_staffId_fkey";

-- AlterTable
ALTER TABLE "PartyInvoice" DROP COLUMN "staffId",
ADD COLUMN     "staffName" TEXT;
