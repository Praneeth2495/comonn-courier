-- AlterTable
ALTER TABLE "EmployeeProfile" ADD COLUMN     "terminatedAt" TIMESTAMP(3),
ADD COLUMN     "terminatedById" TEXT,
ADD COLUMN     "terminationReason" TEXT,
ADD COLUMN     "terminationType" TEXT;

-- CreateTable
CREATE TABLE "EmployeeCtcComponent" (
    "id" TEXT NOT NULL,
    "employeeProfileId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeCtcComponent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeeCtcComponent_employeeProfileId_idx" ON "EmployeeCtcComponent"("employeeProfileId");

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_terminatedById_fkey" FOREIGN KEY ("terminatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeCtcComponent" ADD CONSTRAINT "EmployeeCtcComponent_employeeProfileId_fkey" FOREIGN KEY ("employeeProfileId") REFERENCES "EmployeeProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
