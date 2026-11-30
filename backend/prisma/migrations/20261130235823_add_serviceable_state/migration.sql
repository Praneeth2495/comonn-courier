-- CreateTable
CREATE TABLE "ServiceableState" (
    "id" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ServiceableState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceableState_state_key" ON "ServiceableState"("state");
