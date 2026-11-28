# FR-014 Backup / Restore operating boundary

Status: PARTIAL / runtime BLOCKED,20 November2026. No database backup or restore is authorized by this document.

Read the current implementation, validation and limitations in [FEATURE_DELIVERY.md](FEATURE_DELIVERY.md). Original PRD requires DB plus attachments and leaves retention/DR policy TBD. IT/school operates infrastructure; PIC must approve scope, data use and responsibilities. No automatic deletion policy is supplied.

## Before any real backup (separate review and authorization)

- Confirm system-wide operator approval: exact SUPER_ADMIN user/control tenant; tenant admins cannot export the full system.
- Review/apply only explicitly authorized migrations on a verified disposable identity.016 adds catalogue;013-015 are still pending. Never reset/db-push/seed as a substitute.
- Provision private durable storage outside app/public/uploads, ACL/owner-only access, no symlinks/hardlinks/untrusted writers. Review encryption key custody, encrypted offsite replication and monitoring; never put keys/URL/password in manifests/logs/UI. Test recoverability of the key independently.
- Bind dedicated Prisma client and pg_dump to the same reviewed URL, expected system identifier/database/role/public schema/PostgreSQL major and exact applied migration inventory. Client permissions/version and real snapshot behavior remain unverified.
- Wire the exporter, existing AttachmentStorage and BackupStore only after review. Default API wiring has none and cannot be activated by a posted URL or boolean.
- Snapshot stays open during custom-format dump and copy of all referenced immutable attachments; compare each blob's SHA/size. Verify every encrypted artifact and encrypted manifest before COMPLETED. No missing-attachment downgrade to a DB-only success.
- Capacity limits:64MiB per artifact/dump/manifest, snapshot120s/native dump90s. Oversize must fail, not truncate. Review streaming and background-job deployment before production volumes.

## On failure

Do not mark RUNNING/FAILED as successful or delete partial evidence. Keep encrypted partial files private. Reconcile catalogue and storage, verify no process is active, investigate cause; stale active record intentionally blocks another system capture. No automatic reset/prune/retry. Database/audit failure may leave RUNNING despite a failed request; operator incident handling is required. Generic API errors do not expose native stderr or secrets.

## Restore

Real restore is not implemented as an executable HTTP operation in this delivery. `/restore-preflight` returns BLOCKED until an authorized target provider exists and audits that decision. The engine supports only SYNTHETIC adapters for tests. There is no download/delete/restore execution route.

Future real recovery requires separate authorization and an isolated **empty disposable** target, distinct source instance, exact expected identity, correct version/migration checksums and validated encrypted DB+attachments. Active `novo_test` is rejected. Never restore to production or active QA. Confirm the exact job/target phrase, recheck target just before mutation, stage DB and files, verify constraints/sequences/roles/attachment hashes and reconciliation, then publish using an approved recovery design. Failure/abort errors must remain FAIL; do not claim cross-filesystem/DB atomic recovery without a tested design. Do not run these steps now.

## Application interface

`/admin/backups` uses session cookies/CSRF-aware API. Default SUPER_ADMIN capabilities show BLOCKED; other roles get403. Without configured operator/provider, catalogue/job actions return503 before DB access. No real backup or restore was made during feature delivery.
