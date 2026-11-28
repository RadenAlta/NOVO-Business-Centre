-- Unapplied candidate; no legacy financing is silently converted to procurement.
BEGIN;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "FinancingApplication" f JOIN "CooperativeMember" m ON m.id=f."memberId" WHERE f."tenantId"<>m."tenantId") THEN RAISE EXCEPTION 'Historical financing tenancy requires review'; END IF; END $$;
-- CreateEnum
CREATE TYPE "FinancingStage" AS ENUM ('SUBMITTED', 'REQUEST_APPROVED', 'PROCURED', 'TERMS_APPROVED', 'DELIVERED', 'INVOICED', 'CLOSED', 'REJECTED');

-- DropForeignKey
ALTER TABLE "FinancingApplication" DROP CONSTRAINT "FinancingApplication_memberId_fkey";

-- AlterTable
ALTER TABLE "FinancingApplication" ADD COLUMN     "actualHpp" DECIMAL(14,2),
ADD COLUMN     "actualItems" JSONB,
ADD COLUMN     "bastNo" TEXT,
ADD COLUMN     "bastNotes" TEXT,
ADD COLUMN     "commercialBasis" TEXT,
ADD COLUMN     "costReference" TEXT,
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "invoiceAt" TIMESTAMP(3),
ADD COLUMN     "invoiceNo" TEXT,
ADD COLUMN     "items" JSONB,
ADD COLUMN     "procuredById" TEXT,
ADD COLUMN     "procurementId" TEXT,
ADD COLUMN     "receivedBy" TEXT,
ADD COLUMN     "requestApprovedById" TEXT,
ADD COLUMN     "requestDecision" TEXT,
ADD COLUMN     "requestedById" TEXT,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sellingPrice" DECIMAL(14,2),
ADD COLUMN     "stage" "FinancingStage",
ADD COLUMN     "termsApprovedAt" TIMESTAMP(3),
ADD COLUMN     "termsApprovedById" TEXT;

-- CreateTable
CREATE TABLE "FinancingReceipt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "reversalOfId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinancingReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FinancingReceipt_reversalOfId_key" ON "FinancingReceipt"("reversalOfId");

-- CreateIndex
CREATE INDEX "FinancingReceipt_tenantId_applicationId_createdAt_idx" ON "FinancingReceipt"("tenantId", "applicationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinancingReceipt_tenantId_reference_key" ON "FinancingReceipt"("tenantId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "FinancingApplication_tenantId_id_key" ON "FinancingApplication"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FinancingApplication_tenantId_procurementId_key" ON "FinancingApplication"("tenantId", "procurementId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancingApplication_tenantId_bastNo_key" ON "FinancingApplication"("tenantId", "bastNo");

-- CreateIndex
CREATE UNIQUE INDEX "FinancingApplication_tenantId_invoiceNo_key" ON "FinancingApplication"("tenantId", "invoiceNo");

-- CreateIndex
CREATE UNIQUE INDEX "ProcurementRequest_tenantId_id_key" ON "ProcurementRequest"("tenantId", "id");

-- AddForeignKey
ALTER TABLE "FinancingApplication" ADD CONSTRAINT "FinancingApplication_tenantId_memberId_fkey" FOREIGN KEY ("tenantId", "memberId") REFERENCES "CooperativeMember"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancingApplication" ADD CONSTRAINT "FinancingApplication_tenantId_procurementId_fkey" FOREIGN KEY ("tenantId", "procurementId") REFERENCES "ProcurementRequest"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancingReceipt" ADD CONSTRAINT "FinancingReceipt_tenantId_applicationId_fkey" FOREIGN KEY ("tenantId", "applicationId") REFERENCES "FinancingApplication"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancingReceipt" ADD CONSTRAINT "FinancingReceipt_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "FinancingReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "FinancingReceipt" ADD CONSTRAINT "FinancingReceipt_whole_positive" CHECK (amount>0 AND amount=trunc(amount));
ALTER TABLE "FinancingApplication" ADD CONSTRAINT "FinancingApplication_procurement_terms" CHECK (stage IS NULL OR (principal>0 AND principal=trunc(principal) AND outstanding>=0 AND ("actualHpp" IS NULL OR ("actualHpp">0 AND "actualHpp"=trunc("actualHpp"))) AND ("sellingPrice" IS NULL OR ("sellingPrice">0 AND "sellingPrice"=trunc("sellingPrice")))));
CREATE FUNCTION novo_financing_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE app "FinancingApplication"%ROWTYPE; original "FinancingReceipt"%ROWTYPE; net numeric;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Financing receipts are append-only; use reversal'; END IF;
 SELECT * INTO app FROM "FinancingApplication" WHERE id=NEW."applicationId" AND "tenantId"=NEW."tenantId" FOR UPDATE;
 IF app.id IS NULL OR app.stage IS NULL OR app.stage NOT IN ('INVOICED','CLOSED') OR app."sellingPrice" IS NULL OR NOT EXISTS(SELECT 1 FROM "User" WHERE id=NEW."actorId" AND "tenantId"=NEW."tenantId") THEN RAISE EXCEPTION 'Invalid financing receipt scope/state/actor'; END IF;
 IF NEW."reversalOfId" IS NOT NULL THEN
 SELECT * INTO original FROM "FinancingReceipt" WHERE id=NEW."reversalOfId";
 IF original.id IS NULL OR original."applicationId"<>NEW."applicationId" OR original."tenantId"<>NEW."tenantId" OR original."reversalOfId" IS NOT NULL OR original.amount<>NEW.amount OR original.method<>NEW.method THEN RAISE EXCEPTION 'Invalid financing receipt reversal'; END IF;
 END IF;
 SELECT coalesce(sum(CASE WHEN "reversalOfId" IS NULL THEN amount ELSE -amount END),0) INTO net FROM "FinancingReceipt" WHERE "tenantId"=NEW."tenantId" AND "applicationId"=NEW."applicationId";
 net:=net+CASE WHEN NEW."reversalOfId" IS NULL THEN NEW.amount ELSE -NEW.amount END;
 IF net<0 OR net>app."sellingPrice" OR app.outstanding<>app."sellingPrice"-net THEN RAISE EXCEPTION 'Financing receipt/projection mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "FinancingReceipt_append_only" BEFORE INSERT OR UPDATE OR DELETE ON "FinancingReceipt" FOR EACH ROW EXECUTE FUNCTION novo_financing_receipt_guard();
CREATE FUNCTION novo_financing_snapshot_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Financing history cannot be deleted'; END IF;
 IF OLD.stage IS NOT NULL THEN
 IF NEW."tenantId" IS DISTINCT FROM OLD."tenantId" OR NEW."memberId" IS DISTINCT FROM OLD."memberId" OR NEW."procurementId" IS DISTINCT FROM OLD."procurementId" OR NEW.principal IS DISTINCT FROM OLD.principal OR NEW.items IS DISTINCT FROM OLD.items OR NEW."applicationNo" IS DISTINCT FROM OLD."applicationNo" THEN RAISE EXCEPTION 'Financing request snapshot is immutable'; END IF;
 IF NEW.stage IS NULL OR (NEW.stage<>OLD.stage AND NOT (
 (OLD.stage='SUBMITTED' AND NEW.stage IN ('REQUEST_APPROVED','REJECTED')) OR
 (OLD.stage='REQUEST_APPROVED' AND NEW.stage='PROCURED') OR
 (OLD.stage='PROCURED' AND NEW.stage='TERMS_APPROVED') OR
 (OLD.stage='TERMS_APPROVED' AND NEW.stage='DELIVERED') OR
 (OLD.stage='DELIVERED' AND NEW.stage='INVOICED') OR
 (OLD.stage='INVOICED' AND NEW.stage='CLOSED') OR
 (OLD.stage='CLOSED' AND NEW.stage='INVOICED'))) THEN RAISE EXCEPTION 'Invalid financing workflow transition'; END IF;
 END IF;
 IF OLD.stage IN ('TERMS_APPROVED','DELIVERED','INVOICED','CLOSED') AND (NEW."actualHpp" IS DISTINCT FROM OLD."actualHpp" OR NEW."sellingPrice" IS DISTINCT FROM OLD."sellingPrice" OR NEW."actualItems" IS DISTINCT FROM OLD."actualItems" OR NEW."commercialBasis" IS DISTINCT FROM OLD."commercialBasis") THEN RAISE EXCEPTION 'Approved financing terms are immutable'; END IF;
 IF OLD.stage IN ('DELIVERED','INVOICED','CLOSED') AND (NEW."bastNo" IS DISTINCT FROM OLD."bastNo" OR NEW."receivedBy" IS DISTINCT FROM OLD."receivedBy" OR NEW."deliveredAt" IS DISTINCT FROM OLD."deliveredAt" OR NEW."bastNotes" IS DISTINCT FROM OLD."bastNotes") THEN RAISE EXCEPTION 'Posted BAST is immutable'; END IF;
 IF OLD.stage IN ('INVOICED','CLOSED') AND (NEW."invoiceNo" IS DISTINCT FROM OLD."invoiceNo" OR NEW."invoiceAt" IS DISTINCT FROM OLD."invoiceAt") THEN RAISE EXCEPTION 'Posted financing invoice is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "FinancingApplication_snapshot_guard" BEFORE UPDATE OR DELETE ON "FinancingApplication" FOR EACH ROW EXECUTE FUNCTION novo_financing_snapshot_guard();
COMMIT;
