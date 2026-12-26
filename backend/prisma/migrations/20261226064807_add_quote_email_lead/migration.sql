-- CreateTable
CREATE TABLE "QuoteEmailLead" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "destinationCountryCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuoteEmailLead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QuoteEmailLead_email_idx" ON "QuoteEmailLead"("email");
