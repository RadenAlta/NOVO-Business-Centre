-- Unapplied candidate. Preserve all old amounts/references; NULL category means explicit classification required.
BEGIN;
-- Abort rather than silently repair historical cross-tenant membership or invalid ledger.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM "SavingsAccount" a JOIN "CooperativeMember" m ON m.id=a."memberId" WHERE a."tenantId"<>m."tenantId")
 OR EXISTS (SELECT 1 FROM "SavingsLedgerEntry" WHERE amount<=0) THEN
 RAISE EXCEPTION 'Funding historical data requires explicit review before migration'; END IF;
END $$;
-- CreateEnum
CREATE TYPE "SavingsEntryKind" AS ENUM ('LEGACY', 'DEPOSIT', 'WITHDRAWAL', 'REFUND', 'REVERSAL');

-- DropForeignKey
ALTER TABLE "SavingsAccount" DROP CONSTRAINT "SavingsAccount_tenantId_fkey";

-- DropForeignKey
ALTER TABLE "SavingsAccount" DROP CONSTRAINT "SavingsAccount_memberId_fkey";

-- DropIndex
DROP INDEX "SavingsAccount_tenantId_memberId_key";

-- AlterTable
ALTER TABLE "SavingsAccount" ADD COLUMN     "categoryId" TEXT,
ADD COLUMN     "postingRevision" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SavingsLedgerEntry" ADD COLUMN     "actorId" TEXT,
ADD COLUMN     "kind" "SavingsEntryKind" NOT NULL DEFAULT 'LEGACY',
ADD COLUMN     "reversalOfId" TEXT;

-- CreateTable
CREATE TABLE "SavingsCategory" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "restricted" BOOLEAN NOT NULL DEFAULT false,
    "allowWithdrawal" BOOLEAN NOT NULL DEFAULT false,
    "allowRefund" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "SavingsCategory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SavingsCategory_tenantId_id_key" ON "SavingsCategory"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SavingsCategory_tenantId_code_key" ON "SavingsCategory"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "CooperativeMember_tenantId_id_key" ON "CooperativeMember"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SavingsAccount_tenantId_memberId_categoryId_key" ON "SavingsAccount"("tenantId", "memberId", "categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "SavingsLedgerEntry_reversalOfId_key" ON "SavingsLedgerEntry"("reversalOfId");

-- AddForeignKey
ALTER TABLE "SavingsCategory" ADD CONSTRAINT "SavingsCategory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavingsAccount" ADD CONSTRAINT "SavingsAccount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavingsAccount" ADD CONSTRAINT "SavingsAccount_tenantId_memberId_fkey" FOREIGN KEY ("tenantId", "memberId") REFERENCES "CooperativeMember"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavingsAccount" ADD CONSTRAINT "SavingsAccount_tenantId_categoryId_fkey" FOREIGN KEY ("tenantId", "categoryId") REFERENCES "SavingsCategory"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavingsLedgerEntry" ADD CONSTRAINT "SavingsLedgerEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "SavingsLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve one uncategorized legacy account per member, without assigning invented categories.
CREATE UNIQUE INDEX "SavingsAccount_legacy_member_key" ON "SavingsAccount"("tenantId","memberId") WHERE "categoryId" IS NULL;
ALTER TABLE "SavingsCategory" ADD CONSTRAINT "SavingsCategory_restricted_policy" CHECK (NOT restricted OR NOT "allowWithdrawal");
ALTER TABLE "SavingsLedgerEntry" ADD CONSTRAINT "SavingsLedgerEntry_positive_amount" CHECK (amount>0);
CREATE FUNCTION novo_funding_ledger_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE account_tenant text; current_balance numeric; original "SavingsLedgerEntry"%ROWTYPE;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Posted savings ledger is immutable; use a reversal'; END IF;
 SELECT "tenantId" INTO account_tenant FROM "SavingsAccount" WHERE id=NEW."accountId" FOR UPDATE;
 IF account_tenant IS NULL OR NEW."actorId" IS NULL OR NOT EXISTS (SELECT 1 FROM "User" WHERE id=NEW."actorId" AND "tenantId"=account_tenant) THEN
 RAISE EXCEPTION 'Funding posting requires a same-tenant actor'; END IF;
 IF NEW.kind='LEGACY' THEN RAISE EXCEPTION 'New legacy entries are forbidden'; END IF;
 IF NEW.kind='REVERSAL' THEN
 SELECT * INTO original FROM "SavingsLedgerEntry" WHERE id=NEW."reversalOfId";
 IF original.id IS NULL OR original."accountId"<>NEW."accountId" OR original.kind='REVERSAL' OR original.amount<>NEW.amount OR original.direction=NEW.direction THEN RAISE EXCEPTION 'Invalid savings reversal'; END IF;
 ELSIF NEW."reversalOfId" IS NOT NULL OR NEW.amount<>trunc(NEW.amount) OR (NEW.kind='DEPOSIT')<>(NEW.direction='CREDIT') THEN
 RAISE EXCEPTION 'Invalid savings posting kind or whole Rupiah amount';
 END IF;
 SELECT coalesce(sum(CASE WHEN direction='CREDIT' THEN amount ELSE -amount END),0) INTO current_balance FROM "SavingsLedgerEntry" WHERE "accountId"=NEW."accountId";
 IF current_balance<0 OR current_balance+CASE WHEN NEW.direction='CREDIT' THEN NEW.amount ELSE -NEW.amount END NOT BETWEEN 0 AND 999999999999 THEN RAISE EXCEPTION 'Savings posting violates balance limits'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "SavingsLedgerEntry_append_only" BEFORE INSERT OR UPDATE OR DELETE ON "SavingsLedgerEntry" FOR EACH ROW EXECUTE FUNCTION novo_funding_ledger_guard();
COMMIT;
