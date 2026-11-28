BEGIN;
-- CreateEnum
CREATE TYPE "CateringPeriodStatus" AS ENUM ('OPEN', 'INVOICED');

-- CreateEnum
CREATE TYPE "CateringFeeInvoiceStatus" AS ENUM ('ISSUED', 'PAID');

-- CreateEnum
CREATE TYPE "CateringPackageKind" AS ENUM ('LUNCH', 'SNACK');

-- CreateTable
CREATE TABLE "CateringVendor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CateringVendor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CateringPackage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "kind" "CateringPackageKind" NOT NULL,
    "servicePrice" DECIMAL(14,0) NOT NULL,
    "feeBps" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CateringPackage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CateringPeriod" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "servicePrice" DECIMAL(14,0) NOT NULL,
    "feeBps" INTEGER NOT NULL,
    "status" "CateringPeriodStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CateringPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CateringParticipant" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "identityId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CateringParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CateringFeeInvoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "invoiceNo" TEXT NOT NULL,
    "vendorName" VARCHAR(160) NOT NULL,
    "packageName" VARCHAR(160) NOT NULL,
    "participantCount" INTEGER NOT NULL,
    "servicePrice" DECIMAL(14,0) NOT NULL,
    "feeBps" INTEGER NOT NULL,
    "serviceValue" DECIMAL(14,0) NOT NULL,
    "feeAmount" DECIMAL(14,0) NOT NULL,
    "status" "CateringFeeInvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CateringFeeInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CateringFeePayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "amount" DECIMAL(14,0) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" VARCHAR(80) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CateringFeePayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CateringVendor_tenantId_id_key" ON "CateringVendor"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CateringVendor_tenantId_code_key" ON "CateringVendor"("tenantId", "code");

-- CreateIndex
CREATE INDEX "CateringPackage_tenantId_vendorId_idx" ON "CateringPackage"("tenantId", "vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "CateringPackage_tenantId_id_key" ON "CateringPackage"("tenantId", "id");

-- CreateIndex
CREATE INDEX "CateringPeriod_tenantId_startsAt_id_idx" ON "CateringPeriod"("tenantId", "startsAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CateringPeriod_tenantId_id_key" ON "CateringPeriod"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CateringParticipant_tenantId_periodId_identityId_key" ON "CateringParticipant"("tenantId", "periodId", "identityId");

-- CreateIndex
CREATE INDEX "CateringFeeInvoice_tenantId_createdAt_id_idx" ON "CateringFeeInvoice"("tenantId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CateringFeeInvoice_tenantId_id_key" ON "CateringFeeInvoice"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CateringFeeInvoice_tenantId_periodId_key" ON "CateringFeeInvoice"("tenantId", "periodId");

-- CreateIndex
CREATE UNIQUE INDEX "CateringFeeInvoice_tenantId_invoiceNo_key" ON "CateringFeeInvoice"("tenantId", "invoiceNo");

-- CreateIndex
CREATE INDEX "CateringFeePayment_tenantId_invoiceId_idx" ON "CateringFeePayment"("tenantId", "invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "CateringFeePayment_tenantId_reference_key" ON "CateringFeePayment"("tenantId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "MasterDataRecord_tenantId_id_key" ON "MasterDataRecord"("tenantId", "id");

-- AddForeignKey
ALTER TABLE "CateringVendor" ADD CONSTRAINT "CateringVendor_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringPackage" ADD CONSTRAINT "CateringPackage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringPackage" ADD CONSTRAINT "CateringPackage_tenantId_vendorId_fkey" FOREIGN KEY ("tenantId", "vendorId") REFERENCES "CateringVendor"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringPeriod" ADD CONSTRAINT "CateringPeriod_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringPeriod" ADD CONSTRAINT "CateringPeriod_tenantId_packageId_fkey" FOREIGN KEY ("tenantId", "packageId") REFERENCES "CateringPackage"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringParticipant" ADD CONSTRAINT "CateringParticipant_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringParticipant" ADD CONSTRAINT "CateringParticipant_tenantId_periodId_fkey" FOREIGN KEY ("tenantId", "periodId") REFERENCES "CateringPeriod"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringParticipant" ADD CONSTRAINT "CateringParticipant_tenantId_identityId_fkey" FOREIGN KEY ("tenantId", "identityId") REFERENCES "MasterDataRecord"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringFeeInvoice" ADD CONSTRAINT "CateringFeeInvoice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringFeeInvoice" ADD CONSTRAINT "CateringFeeInvoice_tenantId_periodId_fkey" FOREIGN KEY ("tenantId", "periodId") REFERENCES "CateringPeriod"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringFeeInvoice" ADD CONSTRAINT "CateringFeeInvoice_tenantId_createdById_fkey" FOREIGN KEY ("tenantId", "createdById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringFeePayment" ADD CONSTRAINT "CateringFeePayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringFeePayment" ADD CONSTRAINT "CateringFeePayment_tenantId_invoiceId_fkey" FOREIGN KEY ("tenantId", "invoiceId") REFERENCES "CateringFeeInvoice"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CateringFeePayment" ADD CONSTRAINT "CateringFeePayment_tenantId_recordedById_fkey" FOREIGN KEY ("tenantId", "recordedById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Domain guards: whole Rupiah, explicit fee terms, ordered periods, immutable invoice arithmetic.
ALTER TABLE "CateringPackage" ADD CONSTRAINT "CateringPackage_valid_terms" CHECK ("servicePrice" > 0 AND "feeBps" BETWEEN 0 AND 10000);
ALTER TABLE "CateringPeriod" ADD CONSTRAINT "CateringPeriod_valid_terms" CHECK ("servicePrice" > 0 AND "feeBps" BETWEEN 0 AND 10000 AND "startsAt" < "endsAt");
ALTER TABLE "CateringFeeInvoice" ADD CONSTRAINT "CateringFeeInvoice_valid_snapshot" CHECK (
  "participantCount" > 0 AND "servicePrice" > 0 AND "feeBps" BETWEEN 0 AND 10000
  AND "serviceValue" = "participantCount"::numeric * "servicePrice"
  AND "feeAmount" >= 0 AND "feeAmount" * 10000 = "serviceValue" * "feeBps"
);
ALTER TABLE "CateringFeePayment" ADD CONSTRAINT "CateringFeePayment_positive_amount" CHECK ("amount" > 0);
-- Prevent an accidental duplicate of the exact package and billing window.
CREATE UNIQUE INDEX "CateringPeriod_tenantId_packageId_startsAt_endsAt_key" ON "CateringPeriod"("tenantId", "packageId", "startsAt", "endsAt");
COMMIT;
