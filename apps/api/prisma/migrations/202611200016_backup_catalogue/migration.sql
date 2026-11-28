-- Additive FR-014 catalogue only. This migration is not applied in feature delivery.
CREATE TABLE "BackupJob" (
 "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "requestedById" TEXT NOT NULL,
 "reference" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'REQUESTED', "receipt" JSONB,
 "integrity" TEXT NOT NULL DEFAULT 'NOT_CHECKED', "errorCode" TEXT,
 "startedAt" TIMESTAMP(3), "completedAt" TIMESTAMP(3), "verifiedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "BackupJob_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "BackupJob_status_check" CHECK ("status" IN ('REQUESTED','RUNNING','COMPLETED','FAILED')),
 CONSTRAINT "BackupJob_integrity_check" CHECK ("integrity" IN ('NOT_CHECKED','VALID','INVALID')),
 CONSTRAINT "BackupJob_complete_check" CHECK ("status" <> 'COMPLETED' OR ("receipt" IS NOT NULL AND "completedAt" IS NOT NULL AND "verifiedAt" IS NOT NULL)),
 CONSTRAINT "BackupJob_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "BackupJob_tenantId_requestedById_fkey" FOREIGN KEY ("tenantId","requestedById") REFERENCES "User"("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "BackupJob_tenantId_createdAt_idx" ON "BackupJob"("tenantId","createdAt");
CREATE UNIQUE INDEX "BackupJob_tenantId_reference_key" ON "BackupJob"("tenantId","reference");
-- System-wide capture, not a tenant export. Crash-stale RUNNING jobs block new captures.
CREATE UNIQUE INDEX "BackupJob_one_active_capture" ON "BackupJob"((true)) WHERE "status" IN ('REQUESTED','RUNNING');
