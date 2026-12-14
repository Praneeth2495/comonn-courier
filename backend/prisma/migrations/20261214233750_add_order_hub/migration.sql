-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "hubId" TEXT;

-- CreateIndex
CREATE INDEX "Order_hubId_idx" ON "Order"("hubId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_hubId_fkey" FOREIGN KEY ("hubId") REFERENCES "Hub"("id") ON DELETE SET NULL ON UPDATE CASCADE;
