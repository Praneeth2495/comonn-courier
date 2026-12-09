-- DropForeignKey
ALTER TABLE "SubContractor" DROP CONSTRAINT "SubContractor_createdById_fkey";

-- AlterTable
ALTER TABLE "SubContractor" ALTER COLUMN "createdById" DROP NOT NULL;
ALTER TABLE "SubContractor" ADD COLUMN     "approved" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT;

-- AddForeignKey
ALTER TABLE "SubContractor" ADD CONSTRAINT "SubContractor_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubContractor" ADD CONSTRAINT "SubContractor_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "SubContractorInvite" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),
    "subContractorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubContractorInvite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SubContractorInvite_token_key" ON "SubContractorInvite"("token");

-- CreateIndex
CREATE UNIQUE INDEX "SubContractorInvite_subContractorId_key" ON "SubContractorInvite"("subContractorId");

-- AddForeignKey
ALTER TABLE "SubContractorInvite" ADD CONSTRAINT "SubContractorInvite_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubContractorInvite" ADD CONSTRAINT "SubContractorInvite_subContractorId_fkey" FOREIGN KEY ("subContractorId") REFERENCES "SubContractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
