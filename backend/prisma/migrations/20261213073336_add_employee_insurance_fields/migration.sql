-- AlterTable
ALTER TABLE "EmployeeProfile" ADD COLUMN     "healthInsuranceNumber" TEXT,
ADD COLUMN     "healthInsuranceProvider" TEXT,
ADD COLUMN     "healthInsuranceAmountMonth" DECIMAL(10,2),
ADD COLUMN     "termInsuranceNumber" TEXT,
ADD COLUMN     "termInsuranceProvider" TEXT,
ADD COLUMN     "termInsuranceAmountMonth" DECIMAL(10,2);
