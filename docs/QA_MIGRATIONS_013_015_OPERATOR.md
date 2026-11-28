# QA operator013-015 and SQ05 delivery —20 November2026

## New operator contract

Entry: `scripts/apply-qa-migrations-013-015.ps1`. SHA256: `7CC7F226 71217546 7DC276A3 9CB2E723 47403D7F C2A203CC 3540B8C3 FA72975D`.

Old013-016 operators/review manifest remain unchanged. New entry pins companion core, readonly review scripts and a separately versioned013-015 review manifest. The manifest retains all16 source hashes to detect changes, but `applyNames` is fixed to013/014/015 and the execution staging selection is exactly001-015.016 is never copied into the migration staging directory. The latest Prisma schema still contains BackupJob; official Prisma6 `migrate deploy` applies the staged SQL history, not un-migrated model declarations. No db-push/dev/seed/reset/resolve/restore/retry branch exists. CLI6.19.3 required; cwd and --schema both point to isolated staging so workspace configuration does not select the original all-pending directory. Unknown staged files/config, wrong inventory or checksum fail closed.

Default `Preflight` authenticates host QA READ ONLY using the reviewed container/binding/volume, same fixed127.0.0.1:15436/novo_test/novo_qa/public identity and system ID. Verifies branch/HEAD against local backup ref, all16 SQL/schema/lock hashes,12 successful historical checksums, ownership/schema privileges, data preconditions, no conflicting pending DDL objects, no active sessions/listeners.016 objects must be absent. It never opens a snapshot, stages files or applies SQL. Actual host run observed `PREFLIGHT_PASS_NOT_EXECUTED`,12 Applied, authorized pending013-015, excluded pending016, snapshotRequired=true. No Docker troubleshooting was repeated.

`Apply` requires explicit migration approval and separately reviewed snapshot. It refuses missing confirmation **before native commands**. Snapshot and verification record must be regular files in an operator-private local directory outside repo/cloud/.codex; validate ACL, reject linked ancestors, hold read locks, check archive hash/header, identity and12-migration record, then parse with pg_restore **--list only** from the QA container. No snapshot is created and no restore is executed. Listing checks structural metadata, not a rehearsal of actual restoration; human provenance/completeness review remains required.

Execution repeats authenticated host identity/role checks on the same private connection URL supplied to Prisma, rechecks staged hashes, calls official migrate deploy once, captures sanitized output, and stops on failure. Postcondition is **exactly15 successful matching history rows**, expected013-015 DDL/valid constraints/indexes/enabled triggers/columns, plus016 history/object absence. Source016 stays Pending. Snapshot locks, process environment and original location restored in finally, including null-versus-empty environment state. No automatic history repair or resetting partial deployments. Staging/before/after/sanitized output remain private for review.

## Host usage — Apply NOT RUN

```powershell
pwsh -File 'C:\Users\stude\dev\projects\NOVO-Business-Centre\scripts\apply-qa-migrations-013-015.ps1' -Mode Preflight
```

Only after separate explicit user authorization and a real verified private QA snapshot:

```powershell
& .\scripts\apply-qa-migrations-013-015.ps1 -Mode Apply `
  -ConfirmExplicitApproval -ConfirmSnapshotReviewed `
  -SnapshotPath $ReviewedPrivateSnapshotPath `
  -SnapshotSha256 $ReviewedArchiveSha256 `
  -SnapshotRecordPath $ReviewedPrivateSnapshotRecordPath
```

Those variables must come from the actual approved backup; no defaults or fabricated record are provided. Record fields: `format=NOVO_QA_SNAPSHOT_V1`, `archiveType=pg_dump_custom`, actual `archiveSha256`, `complete=true` only after capture/listing/provenance review, real `capturedAt`, `identity` matching the review manifest (database/role/schema/version/system_id), and `migrationHistory` containing exactly12 actual baseline name/sha256 entries. A self-declared complete flag does not replace the hash, archive parser, host identity and explicit approval gates. Private dump listing/restore capability and OS-specific file/ACL operations remain to be validated with the real approved snapshot. No snapshot or native deployment was made during this task.

## Tests

`scripts/test-qa-migrations-013-015.ps1`: **33/33 PASS**, pure orchestration/record mocks plus actual Stage/VerifyStage AST execution on temporary SQL files and a dummy placeholder, not a database dump. Covers selection001-015, missing approvals, wrong identity/role/history/hash, bad snapshot/listing,016 injection, unexpected Prisma config, late-preflight change, native failure without retry, failed postcheck and resource release. Actual entry with Apply/no authorization performs zero native calls and restores environment. All PowerShell parser checks and Node syntax PASS. Real positive Apply/native deployment/postcondition NOT RUN; mock PASS is not a migration PASS.

## SQ05 implementation

Read actual PRD v4 SQ05: central Axios HTTP client, environment API root, timeout, response handling; evidence success/invalid response/timeout. Axios1.21.1 installed exactly with scripts disabled; lock diff adds only Axios and its dependency graph, no unrelated package update. Existing RequestInit/session/ApiError interfaces preserved. Pages/auth/import/uploads/private downloads use the same centralized Axios client (fetch adapter, no independent application fetch path). Cookies include credentials, CSRF remains memory-only; no bearer/provider key or browser token storage. Caller-provided arbitrary CSRF is discarded in favor of current session token on mutations only.

Validated API-origin/path prefix, rejected absolute/protocol-relative/traversal/backslash URLs, redirects rejected to protect custom token headers.30s timeout reports unknown mutation outcome and asks to inspect history; no automatic retry. Native FormData boundary/private Blob, exact JSON money, abort propagation and late401 session epoch guard retained/tested. Lazy transport chunk keeps initial bundle451.57kB and Axios59.42kB (no chunk-size warning); no real Core Web Vitals/browser performance claim. Standard URL/AbortController features, Baseline Widely Available target; no volatile connection-allowlists API or skill configuration enabled.

Web **157/157 PASS**,16 test files:20 client boundary tests,3 actual Axios loopback HTTP tests (synthetic JSON/media/redirect/abort), and existing feature/UI/cache/logout suites. Real ephemeral HTTP test is not browser E2E, a real cookie-session test or database persistence proof. Web typecheck/lint/build PASS; API typecheck/lint/build PASS, API runtime source unchanged. Historical API424+1 OS-symlink SKIP not relabeled as a fresh API test run. Request client follows [official request configuration](https://axios-http.com/docs/req_config), [cancellation](https://axios-http.com/docs/cancellation) and fetch adapter semantics. Skill search/retrieve found an opt-in volatile networking guide; it was not applied and no browser experimental feature was enabled.

## Remaining gates

SQ05 now PARTIAL (implemented/tested transport; official demonstration/browser/quest evidence still open). No whole quest newly DONE from mocks. Main19 partial/1 blocked unchanged; Side38 partial/2 blocked/2 not-started in the conservative matrix. SQ12 requires honest pre-implementation design/review evidence; do not backdate mockups. SQ27 explicitly requires PIC communication/channel permission and authentic account, so no unapproved outbound integration is enabled. FR012 still BLOCKED on official SIMS contract/data permission.

For application integration after approved013-015: Catering, Funding, Financing, Reporting, Attachments and F5 synthetic persistence/rollback/tenant checks; metadata Backup still requires separately approved016. Original016 and all historical acceptance/evidence remain untouched. No migration, snapshot, fixture write, browser E2E, commit/push/merge/deployment performed.
