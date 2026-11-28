# Migration013-016 final review —20 November2026

**No migration executed.**013-015 SAFE conditionally for disposable QA after explicit approval, verified snapshot and quiescence.016 BLOCKED on an explicit reviewed atomicity contract. The four-migration batch remains BLOCKED until that is resolved; no original migration was edited.

## Source and observed QA checks

All four SQL files read in full and compared with current Prisma models.013 creates Catering tables/enums, tenant-composite keys, ordered-period/amount/arithmetic checks; User key prerequisite is012.014 adds categories and legacy-compatible columns, replaces specific001 FKs/index, creates member compound key and append-only/balance/reversal trigger; migration intentionally rejects historical invalid data rather than repairing it.015 depends on014's member key, adds receipt/workflow data and immutable financial/BAST/invoice guards.016 creates BackupJob, control-tenant/user FKs, status/integrity/completion checks and one-active-capture partial index. Additional checks/triggers/partial indexes are intentionally SQL-only Prisma limitations, not omitted model features. No duplicate pending object names found in live public schema.

Authenticated host READ ONLY observations: `novo_test`/`novo_qa`/`public`, PostgreSQL170012, system ID7708760802101465122.001-012 all finished, no rollback and12/12 SHA256 match local bytes. Container/mount/binding match pinned QA. Role owns all7 existing tables affected by DDL and has schema usage/create; it is a **QA superuser**, which is not a recommended production application-role configuration. Counts for cross-tenant savings membership, nonpositive ledger, cross-tenant financing are all0. Other active sessions0; acceptance listeners absent. Snapshot inventory:322 public columns,105 validated constraints,95 valid/ready indexes,6 noninternal triggers. These are current observed metadata counts, not a new historical acceptance transcript.

##016 atomicity decision

013-015 contain BEGIN/COMMIT.016 currently does not. This alone **does not prove partial application**: PostgreSQL executes multiple statements in one Simple Query message as one implicit transaction unless explicit control changes that behavior ([official protocol](https://www.postgresql.org/docs/17/protocol-flow.html#PROTOCOL-FLOW-MULTI-STATEMENT)). Conversely, Prisma's established SQL-migration guidance documents explicit opt-in for PostgreSQL ([official Prisma migration guidance](https://www.prisma.io/blog/prisma-migrate-dx-primitives)). Installed CLI6.19.3/schema engine c2990dca591cba766e3b7ef5d9e8a84796e47ab7 verified; the exact batch-delivery implementation was not independently proven here. Therefore do not assert either guaranteed partial commit or verified automatic rollback for016.

Minimal portable proposal: add **BEGIN;** before016's first statement and **COMMIT;** after its final index, without changing business DDL. [Exact proposed patch](016-atomicity.PROPOSED.patch), **not applied**. It contains no nontransactional/concurrent index operation that would require opting out. Approval is needed to apply that pending-file patch and refresh its reviewed checksum; do not change an already applied migration or silently modify this review manifest.

Each migration is its own transaction; the four-file deployment is **not globally atomic**. If014 fails after013 committed,013 remains applied. Migration-history bookkeeping/failure records must be inspected independently of DDL rollback. No automatic retry, resolve, down migration, reset or restore is authorized.

## Host commands ready for review

Run host PowerShell7 (outside the restricted Codex sandbox), unchanged current branch:

```powershell
Set-Location 'C:\Users\stude\dev\projects\NOVO-Business-Centre'
$r = & .\scripts\review-qa-migrations.ps1 | ConvertFrom-Json
$r | Select-Object status, readyForMigration, identity, pending
```

This command was actually tested; it only inspects Docker/host metadata and uses Prisma READ ONLY. Default result currently `BLOCKED_016_EXPLICIT_ATOMICITY_REVIEW`, readyForMigration=false. It verifies all16 reviewed SQL hashes, schema/migration-lock, successful001-012 checksums, role/ownership, live object collisions and history preconditions. Credentials exist only in process memory/environment, are not printed, and are restored/cleared in finally. It neither changes Docker context nor applies SQL.

After explicit authorization of the016 patch, verify content, apply only that proposal, then refresh only the reviewed pending016 hash in `qa-migrations-013-016.review.json` through review. Do not automatically accept a changed second file or future017. Original historical001-012 remain pinned. The operator stages exact reviewed schema/SQL bytes outside the repository to prevent applying extra pending files or changing WIP; Prisma Migrate, not a fabricated history INSERT, records the result.

## Non-destructive QA snapshot procedure — prepared, NOT RUN

1. Ensure only disposable QA identity above; quiesce writers manually without stopping unrelated processes. Confirm no other transactions/listeners, and reserve an operator-owned **private local directory outside repo, cloud/Drive and Codex experiment roots**, with only operator/SYSTEM/Administrators ACL. Do not change ACL automatically; no snapshot was created during this review.
2. Capture metadata review JSON in that private directory. Take a PostgreSQL custom-format logical dump with native byte-preserving PowerShell7.4+ redirection. Under the verified container, use `docker --context desktop-linux exec novo-cp6-qa-pg17 sh -ec 'test "$POSTGRES_USER" = "novo_qa"; test "$POSTGRES_DB" = "novo_test"; export PGPASSWORD="$POSTGRES_PASSWORD"; exec pg_dump --host=127.0.0.1 --username=novo_qa --dbname=novo_test --format=custom --no-owner --no-privileges --no-password --lock-wait-timeout=10s'`. Redirect to a **new, nonexisting** file in that private directory; check native exit code before accepting it. No password literal or database URL in command/log. Do not use a multiline CRLF shell argument.
3. Verify nonempty PGDMP header, SHA256 and archive listing using a reviewed compatible pg_restore binary in **list-only mode**. A header/hash alone does not establish a complete usable snapshot. Bind the review record to QA system ID, source migration checksums and capture time. Keep failed/partial files private and label failed; never silently overwrite an older snapshot. This is a DB-only pre-DDL snapshot, not a claim of FR014 complete DB+attachment backup; DDL here does not modify existing blob files. Retain their private storage unchanged. Access/global-role state is not backed up by `--no-owner --no-privileges`; retain observed role metadata separately. Private storage/offline encryption custody require operator review; do not upload plaintext dumps.
4. If no reviewed archive-listing method/private destination is available, STOP. No live-volume filesystem copy, container reset, pg_restore execution or database replacement is permitted. PostgreSQL [pg_dump documentation](https://www.postgresql.org/docs/17/app-pgdump.html) defines the consistent logical dump/custom format; this snapshot has not yet been made or rehearsed.

## Conditional application command — prepared, NOT EXECUTED

[Proposed operator](../scripts/apply-qa-migrations.PROPOSED.ps1) has parser validation only. It refuses missing explicit approval or reviewed snapshot, wrong/private-path/ACL/header/hash, failed identity/history checks and unwrapped016. It stages only the16 pinned migration files; exactly013-016 must be pending. Current source intentionally cannot pass its016 gate. No migration resolve/reset/db-push/dev/seed or restore call exists.

Only after separate user authorization, approved016 patch/hash refresh and a verified private QA snapshot, review these parameters with the actual private absolute path/hash:

```powershell
& .\scripts\apply-qa-migrations.PROPOSED.ps1 `
  -ConfirmExplicitApproval -ConfirmSnapshotReviewed `
  -SnapshotPath $ReviewedPrivateQaSnapshotPath `
  -SnapshotSha256 $ReviewedPrivateQaSnapshotSha256
```

These two snapshot variables must be supplied from the actual reviewed snapshot; they do not exist implicitly. Do **not** run naked `migrate deploy` against a default .env target. Proposed operator injects the fixed verified QA URL privately, uses staged reviewed SQL, captures sanitized CLI output, restores environment, and retains staging/metadata on success/failure.

Postcheck (`review-qa-migrations.ps1 -Postcheck`, readonly) requires16 successful records and exact checksums, all expected tables/types/indexes/functions/constraints/triggers/columns, valid/ready indexes and enabled triggers, unchanged identity and no active sessions. Full definitions are captured for comparison. This checks structural presence/integrity; it is not a replacement for financial/concurrency tests or an automatic schema-repair tool. The postcheck branch is NOT RUN while only12 are applied. Unexpected history/schema/other schema changes => FAIL and manual review. Operator/deployment path has NOT been validated by real migration execution; successful parser/preflight is not an execution PASS.

## Failure/recovery and feature integration

If any CLI/postcheck fails, stop; preserve private snapshot, before/after metadata and sanitized log. Determine committed migrations and failed history rows read-only. Explicit transaction rolls back the failing file's DDL; earlier files remain. No automatic resolve/rolled-back marker/rollback SQL/restore or deleting partial objects. Any forward correction or history repair needs exact reviewed findings and separate authorization; real PostgreSQL restore remains prohibited.

After migration success **and separate synthetic-write approval**, use two run-owned synthetic tenants. Recovery must use registered run identity and exact owned IDs, never a global prefix delete; unknown residue or cleanup failure is FAIL. Run: (1)Catering workflow/fee/payment/audit, (2)Funding balances/restricted/reversal/concurrency, (3)Financing procurement/HPP/current proof/BAST/invoice/receipt rollback, (4)Reporting independent raw-row/WIB reconciliation, (5)Attachments private metadata/blob/hash/staleness/tenant boundaries, (6)F5 AiInteraction+audit atomic persistence and fallback (no real provider), (7)BackupJob catalogue/audit/uniqueness with synthetic engine only. Assert row/ledger/audit effects then cleanup, independent residue0 and free listeners. Respect FK/append-only protections: tests must be transaction-scoped or have an explicitly reviewed cleanup design; do not disable triggers or CASCADE existing history. Fixtures and mutable tests are prepared conceptually, NOT RUN or implicitly authorized.

## Remaining Side Quest choice

SQ05 Axios: package not available in the local project cache; adding a dependency/lock update needs a scoped dependency step. SQ12 cannot retroactively fabricate a pre-development mockup. SQ27 requires a legitimate messaging account/channel and data consent. **SQ18 chosen and implemented offline**: six legacy synthetic intent configurations, train-partition-only3-fold CV,10 passing tests, no final model/refit/serialization and no F4/holdout evaluation. Actual results all macro-F1≈0.437698, delta0, no improvement claim or serving-model promotion. Results/limitations in README and experiment JSON. SQ18 stays PARTIAL; no quest DONE from mocks. FR012 remains BLOCKED on official SIMS contract/PIC/IT permission.
