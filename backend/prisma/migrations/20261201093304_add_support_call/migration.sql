-- CreateTable
CREATE TABLE "SupportCall" (
    "id" TEXT NOT NULL,
    "exotelCallSid" TEXT NOT NULL,
    "callerPhone" TEXT NOT NULL,
    "orderId" TEXT,
    "transcript" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RESOLVED',
    "escalationReason" TEXT,
    "durationSeconds" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupportCall_exotelCallSid_key" ON "SupportCall"("exotelCallSid");

-- CreateIndex
CREATE INDEX "SupportCall_orderId_idx" ON "SupportCall"("orderId");

-- CreateIndex
CREATE INDEX "SupportCall_callerPhone_idx" ON "SupportCall"("callerPhone");

-- AddForeignKey
ALTER TABLE "SupportCall" ADD CONSTRAINT "SupportCall_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
