# Database readiness and feature continuation — 20 November 2026

## Access diagnosis (observed, read-only)

PowerShell7.6.9; Docker CLI29.9.3; active context `desktop-linux`, endpoint `npipe:////./pipe/dockerDesktopLinuxEngine`. In the restricted Codex session, `docker version/inspect` failed permission denied and `wsl --status` returned E_ACCESSDENIED. The same read-only Docker operations **outside the sandbox** succeeded: Engine29.9.3, container `novo-cp6-qa-pg17` running/healthy, image `postgres:17-alpine`, loopback-only15436→5432. WSL reported docker-desktop/default version2. Windows `com.docker.service` was stopped while the Linux Engine was demonstrably serving; this is not evidence that starting that service is needed.

Cause supported by the comparison: sandbox access restriction, not an unavailable Engine or CLI/server version mismatch. No context, ACL, OS permission, service, container or volume was changed. Mount observed: volume `801f24826579d9cf556b9bde445b03447e2511b0d4fb7b8ca3688aabb67a3905` at `/var/lib/postgresql/data`. This observation is not blanket authorization to modify it.

Simplest safe procedure: use a normal host PowerShell7 session under the Docker Desktop user (or explicitly approved read-only execution outside Codex sandbox) for `docker --context desktop-linux version` and `docker --context desktop-linux inspect novo-cp6-qa-pg17 --format '{{.State.Status}}'`. No context switch/reset/admin ACL change is needed on the evidence observed. Do not assume default-sandbox access has been permanently changed.

## Authenticated host PostgreSQL verification

A temporary process-only connection string was built from the verified container credential contract and fixed loopback binding, never printed, then restored in finally. Dedicated Prisma connection to127.0.0.1:15436 used RepeatableRead plus `SET TRANSACTION READ ONLY`; only identity and `_prisma_migrations` metadata were read. Connection exit0, system identifier `7708760802101465122`, version170012/PostgreSQL17.12, database `novo_test`, role `novo_qa`, schema `public`.12 history records finished, none rolled back;013-016 absent. No business rows, fixture, migration, backup or restore were written. This query did not independently recertify every historical checksum against files.

## Static migration review — no execution

Prisma schema validation exit0. No obvious conflicting table/type/index names or missing sequential composite-FK prerequisites found in source review. **This is not a PostgreSQL migration PASS.** No migration edited or applied.

| Migration | Reviewed impact/dependency | Remaining execution gate |
| --- | --- | --- |
|013 Catering | Add vendor/package/period/participant/fee invoice/payment tables; tenant-composite FKs and MasterData compound key; valid terms/snapshot arithmetic; explicit transaction | Synthetic data, FK/check/unique and invoice/payment transaction behavior |
|014 Funding | Categories, legacy classification, member/category uniqueness, append-only ledger/actor/balance/reversal guards; replaces specific001 indexes/FKs; preserves unclassified legacy accounts | Historical cross-tenant/nonpositive data precheck; balance/reversal/concurrency behavior; no automatic repairs |
|015 Financing | Add workflow snapshots/receipts; uses CooperativeMember compound key introduced by014 and existing User tenancy; immutable snapshot/append-only receipt triggers | Historical tenancy precheck; stage transition/projection/receipt trigger ordering and transactional rollback |
|016 Backup catalogue | Add BackupJob, tenant/requester composite FK (User key from012), state/completion checks, single-active system capture partial index | Metadata/audit atomicity, active-job uniqueness and unavailable-provider behavior; no native backup/restore |

013-015 use explicit BEGIN/COMMIT.016 does not wrap the whole file in an explicit transaction: a later-statement failure could leave partial DDL under standard migration execution. Review transactional application before authorizing execution; do not rewrite or reapply automatically. Applied012 and migrations013-016 source remain unchanged.

## Small controlled validation plan (requires separate synthetic-write/migration authorization)

First review exact013-016 candidate checksums, approved container/volume/bindings and authenticated host identity again; confirm successful001-012 checksums, migration preconditions, no unexpected pending migration or run residue. Authorize only reviewed migrations on disposable QA, then synthetic tenant/run-bound tests, teardown and independent read-only checks. No production/active-QA restore, reset, seed or replacement database. Do not use migrate deploy blindly if other pending migrations exist. Do not infer fixture authorization from read-only access.

| Feature | PostgreSQL acceptance needed |
| --- | --- |
| Catering FR009 | Vendor→package/period→synthetic participant→fee invoice→partial/full payment; duplicate/overpayment/tenant rejection and atomic audit/rollback |
| Funding FR010 | Categorized account/legacy boundary, deposit/withdrawal/restricted refund, concurrent balance, reversal and append-only trigger; independently reconcile ledger |
| Financing FR011 | Procurement→actual HPP/approved terms→current cost/BAST proof→invoice→receipt/reversal; conflicts, stale proof, immutable snapshot and projection reconciliation |
| Reporting FR013 | Read-only per-unit query execution against known synthetic persisted rows; exact money, half-open WIB bounds, tenant/role isolation and raw-row reconciliation |
| Attachments FR008 | Metadata/audit + private synthetic media, missing/corrupt/stale proof rejection, cross-role/tenant read/upload guards; persistent mount/ACL and compensation failures |
| F5 | Safe aggregates, AiInteraction+audit atomic persistence/rollback, own-tenant history/fallback label; live provider/data/budget approval remains separate |
| Backup FR014 | Real PostgreSQL catalogue/audit transitions with synthetic backup adapter, single-active uniqueness, failure/verify history; native pg_dump/private durable storage and restore remain separately pending |

## FR012 SIMS: BLOCKED external integration

Read actual original/v4 PRD, section8.3/23/24, FR012/NFR002: API sync into **local NOVO Master Data**, local runtime when SIMS unavailable, external SIMS ID, manual/scheduled/incremental sync, lastSyncedAt and sync/error logs. Developer supplies integration client; school IT supplies official endpoint/credential and maintains SIMS. Existing manual import and protection of SIMS-managed fields remain unchanged.

Still unavailable in supplied repository/contracts: official versioned base URL/endpoints, approved request/response field definitions and external-ID mapping, authentication/scopes and authorized test credentials, pagination/delta/deletion semantics, authoritative fields/conflict rules, schedule/rate/retry contract. PIC/IT must also approve lawful access, permitted student/teacher/employee fields, purpose, minimization/retention and synthetic test access. No external endpoint, credential, schema, sync behavior or permission was invented; no personal data synchronization or direct SIMS DB query performed.

## Delivered independent feature

SQ24 scope refusal in the existing assistant route, documented/tested in [README](../README.md#sq-24-cooperative-assistant-scope-20-november-2026). No dependency, migration, frontend, model, training or holdout change.42/42 targeted non-DB tests PASS; full feature regression/build results in [FEATURE_DELIVERY](FEATURE_DELIVERY.md). Remaining false-positive/semantic/ML deployment limitations are explicit; no quest is marked complete solely on mocks.

Next: review and separately authorize013-016 plus run-owned synthetic feature validation now that host access is proven. Continue source delivery from remaining quests without treating this plan as permission to mutate QA or enable an external provider.
