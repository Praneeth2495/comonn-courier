-- AlterTable
ALTER TABLE "PartyInvoice" ADD COLUMN     "staffId" TEXT;

-- AddForeignKey
ALTER TABLE "PartyInvoice" ADD CONSTRAINT "PartyInvoice_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
