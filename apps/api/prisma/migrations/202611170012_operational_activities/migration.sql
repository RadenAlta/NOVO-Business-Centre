BEGIN;

CREATE TYPE "OperationalActivityUnit" AS ENUM ('STORE', 'SHUTTLE', 'CATERING', 'FUNDING', 'FINANCING');
CREATE TYPE "OperationalActivityCategory" AS ENUM ('INVENTORY', 'SALES', 'SERVICE', 'ADMINISTRATION');

CREATE UNIQUE INDEX "User_tenantId_id_key" ON "User"("tenantId", "id");

CREATE TABLE "OperationalActivity" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "unitCode" "OperationalActivityUnit" NOT NULL,
    "noteDeidentified" VARCHAR(500) NOT NULL,
    "category" "OperationalActivityCategory" NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OperationalActivity_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OperationalActivity_revision_positive" CHECK ("revision" >= 1),
    CONSTRAINT "OperationalActivity_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "OperationalActivity_tenantId_createdById_fkey" FOREIGN KEY ("tenantId", "createdById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "OperationalActivity_tenantId_occurredAt_id_idx" ON "OperationalActivity"("tenantId", "occurredAt", "id");
CREATE INDEX "OperationalActivity_tenantId_unitCode_occurredAt_idx" ON "OperationalActivity"("tenantId", "unitCode", "occurredAt");

COMMIT;
