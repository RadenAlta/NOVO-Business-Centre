# Latest QA operator Stream fix —21 November2026

Versioned streamfix operator/core prepared for review; original7CC7 operator and all migration SQL unchanged. Root cause proven: async VoidTaskResult leaked into VerifySnapshot success output, producing an array and StrictMode member failure; old cleanup can mask the primary Record failure with Stream error. Fixed scalar lease/ownership/disposal/error preservation, no guard bypass. On host PowerShell7.7.0: original33/33 + fixed33/33 + stream13/13 PASS; parser/diff/integrity PASS. Actual new preflight READ ONLY PASS,12 Applied/013-015 candidates/016 Pending. No Apply, real snapshot or original snapshot/record access. Use new candidate only after review; do not rerun old Apply. [Diff/hash/test details](QA_OPERATOR_STREAMFIX_2026-11-21.md). App/quest scope unchanged; native deployment/integration still requires explicit authorization.

# Latest scoped migration operator and SQ05 —20 November2026

New013-015-only operator implemented/tested; staging001-015, pre12/post15 Applied,016 must stay Pending/absent, identity/role/source hashes/private snapshot gates retained.33 offline checks PASS, actual host Preflight READ ONLY PASS; Apply/snapshot NOT RUN. Old operator/016 SQL preserved. SQ05 centralized Axios1.21.1 source delivered with cookies/CSRF, native multipart/private download,30s timeout, abort, redirect/path guards and late401 isolation. Web157/157 PASS; Web/API build/typecheck/lint PASS. SQ05 PARTIAL, no quest promoted DONE. [Operator/commands/evidence](QA_MIGRATIONS_013_015_OPERATOR.md). Remaining not-started SQ12/27 need honest mockup/PIC/channel evidence; FR012 external contract/permission remains BLOCKED. All20+42 targets preserved; no DB write or deployment.

# Latest final migration review and SQ-18 —20 November2026

013-015 SAFE conditionally for reviewed disposable QA;016 and the four-file batch BLOCKED pending approval of explicit BEGIN/COMMIT contract and checksum refresh. Original SQL unchanged; PostgreSQL Simple Query can be implicitly atomic, so lack of BEGIN alone is not proof of partial commit. Host READ ONLY preflight PASS for identity/role/ownership/collisions/data conditions and12/12 historical checksums. Review-only host script tested, apply operator/proposed016 patch prepared but NOT executed. See [FINAL_MIGRATION_REVIEW](FINAL_MIGRATION_REVIEW.md). SQ18 offline legacy intent tuning implemented: six real synthetic train-partition-only CV configurations, mean macro-F1≈0.437698 each, delta0,10/10 tests PASS; no F4/holdout/final-model change. SQ18 now PARTIAL, not DONE. Remaining not-started:SQ05/12/27; FR012 still BLOCKED on official SIMS contract/data permission. No DB write, backup, migration, restore, commit or deployment.

# Latest database access and SQ-24 delivery — 20 November 2026

Docker permission failure is sandbox-specific: approved host read-only inspection and authenticated Prisma READ ONLY connection PASS (QA17.12/novo_test/novo_qa/public, expected system identity,12 completed migrations). No OS/container/context/database change;013-016 remain pending, statically reviewed without edits. FR012 BLOCKED on official SIMS contract and PIC/IT data authorization. Existing assistant now refuses out-of-context questions before DB/ML/persistence;42 targeted mock/non-DB tests PASS with12 documented prompts. SQ24 moves not-started→PARTIAL, not DONE; no new whole Main/Side Quest completion. Details: [DATABASE_READINESS](DATABASE_READINESS.md), [FEATURE_DELIVERY](FEATURE_DELIVERY.md), [README evidence](../README.md#sq-24-cooperative-assistant-scope-20-november-2026). Preserve historical acceptance; next gate is reviewed migration/fixture authorization, not another QA harness.

# Latest Backup/Restore delivery - 20 November 2026

FR-014 / NFR-009 **PARTIAL**: encrypted DB+attachment engine, private storage, read-only snapshot exporter source, atomic catalogue/audit source, restore safety checks (synthetic execution only) and connected BLOCKED admin UI. API382 PASS+1 OS-symlink SKIP; Web124/124 PASS. Migration016 prepared/unapplied;013-015 preserved. Actual PostgreSQL/native backup/restore/persistent volume/browser validation PENDING. Retention remains TBD; no real restore endpoint. FU-02/03/04/05 and SQ-01/03/06/10/11/13 supported at source/mock level; no whole20 Main/42 Side Quest completion promoted. Historical evidence/acceptance pin definitions preserved; current app feature mount requires future candidate review, not automatic pin refresh. See [FEATURE_DELIVERY.md](FEATURE_DELIVERY.md) and [BACKUP_RESTORE.md](BACKUP_RESTORE.md). Next: FR-012 after external contract/data authorization.

# Latest Attachments delivery - 20 November 2026

FR-008 **PARTIAL**: same Attachment/AuditLog/UPLOAD_DIR service now has target/tenant/RBAC-checked upload/list/detail/history/private download, content/hash/path guards, Financing cost/BAST snapshot binding and selected-proof transition gates. Financial terms remain unchanged; no signing/deletion policy invented. API319 PASS+1 OS-symlink SKIP, Web115/115 PASS; build/typecheck/lint/Prisma/diff checks in [FEATURE_DELIVERY.md](FEATURE_DELIVERY.md). No new migration/dependency;013-015 unchanged/pending. Real PostgreSQL + persistent volume integration/browser verification PENDING. F5/Catering/Funding/Reporting/historical evidence preserved. No quest promoted complete. Next: FR-014 backup/restore for private binaries+metadata, with separate execution authorization.

# Latest Reporting Core delivery - 20 November 2026

FR-013 **PARTIAL**: six per-unit read-only report views with WIB periods, exact signed money, snapshots, paginated journal details, financial rollforward checks and explicit data limitations. `/reports` UI uses actual `/api/v1/reports/:unit`; sensitive unit permissions preserved. API246/246 and Web94/94 regressions PASS; detailed commands and pending validations in [FEATURE_DELIVERY.md](FEATURE_DELIVERY.md). No new migration;013/014/015 and existing workflows unchanged. Real PostgreSQL SQL execution/row reconciliation/performance/browser verification PENDING, Docker denied. No quest promoted complete; F5/Catering/Funding/Financing and historical evidence preserved. FR-012 not a runtime dependency. Next: FR-008 authorized cost/BAST attachment integration.

# Latest Financing delivery - 20 November 2026

FR-011 **PARTIAL**: existing PR/application/receivable models now implement explicit procurement -> approved actual HPP/price -> full BAST -> invoice -> partial/full receipt -> auditable reversal. No default interest/markup/schedule or legacy conversion. API187/187 and Web66/66 mocked/component regressions PASS; build/typecheck/lint/Prisma checks recorded in [FEATURE_DELIVERY.md](FEATURE_DELIVERY.md). Migration015 prepared only;013/014 preserved/unapplied; PostgreSQL persistence/trigger/concurrency/browser validation PENDING, Docker denied. PIC commercial/role/deviation/partial-delivery/document decisions remain open. F5/Catering/Funding preserved. No quest-wide completion promoted. Next: FR-013 unit-specific Reporting Core, not QA Harness work.

# Latest Funding delivery — 20 November 2026

FR-010 **PARTIAL**: existing SavingsAccount/SavingsLedgerEntry extended with configurable categories, eligible member accounts, explicit legacy classification, exact balances, atomic audited/idempotent posting, policy-gated withdrawals/refunds, full reversal, WIB history and restricted-fund reconciliation/UI. API127/127 and Web43/43 mocked/component regressions PASS; build/typecheck/lint/Prisma validation PASS. Migration014 prepared, **not applied**; Catering013 unchanged/unapplied. PostgreSQL persistence/trigger/concurrency/browser verification PENDING (Docker denied), policy approval remains separate. No quest-wide completion promoted; F5/Catering and historical evidence preserved. Details/commands: [FEATURE_DELIVERY.md](FEATURE_DELIVERY.md). Next: FR-011 procurement/HPP/BAST, not QA Harness work.

# Current handoff — Catering20November2026

- FR-009 source core implemented; migration `202611200013_catering_vendor_fees` only prepared. New Catering router/money/schema/shared contracts/React page/tests extend legacy orders; app.ts adds router import/mount after auth/CSRF, pages.tsx wraps the new workflow and retains the old form. F5 source and all historical evidence/baselines remain untouched. No commit/push/deployment.
- Financial boundaries: fee only, not gross consumption revenue; price/sharing/count snapshots, no silent rounding/proration, no participant mutation after invoice, audited serializable writes with stable payment references and overpayment rejection. Existing global Finance permissions unchanged. Module-local write allowlist is conservative pending PIC confirmation.
- Schema validate/client generation and builds/tests run without database. Docker inspect still denied; migration/QA writes/browser not executed. See [FEATURE_DELIVERY.md](FEATURE_DELIVERY.md) for final results and remaining verification. Never reuse old acceptance manifest pins against intentionally changed source or update them automatically.
- **Next small task: FR-010 Funding categories and ledger-derived savings**, with separate reviewed additive schema and no silent conversion of restricted funds into income. Catering PostgreSQL validation still requires identity/authorization; do not start Browser Harness/Protocol3 work.

## Prior F5 handoff — 19 November 2026

- Branch remains `codex/continue-04l-from-backup`, HEAD `7120b5180a9aa1992676b84b87acdfeb7b12a39b`; no stage/commit/push/merge/deploy. Existing WIP preserved. Harness/Protocol3 work is explicitly deferred by user.
- Implemented GE-05/AS-008 F5 slice: new contracts/provider/router/tests and Web card/CSS/tests; app.ts only imports/mounts router after auth/CSRF; pages.tsx mounts card and adds dashboard load error; env config/provider opt-in and contracts export added. Existing schema/model/Finance RBAC/App.tsx/evidence/operators untouched. Candidate/acceptance manifests remain immutable history and will no longer validate intentionally changed source; never auto-repin/reuse them.
- API mocks24/24 and Web regressions25/25PASS; typechecks/builds PASS; actual APIhealth200/newendpoint unauth401/Webindex+asset200 smoke without DB or browser. Docker metadata read failed permission; no DB writes/provider calls/migration/E2E/retraining. See [FEATURE_DELIVERY.md](FEATURE_DELIVERY.md) for exact commands and source/acceptance limits.
- GE-05/fullquest status remains partial. **One next task:** authorized run-owned synthetic QA verification of F5 persistence/history/audit rollback, then separately approved provider smoke. While waiting, safe DS/source feature work may continue. Do not reopen browser harness. Existing old checkpoints below are historical, not current work instructions.

# Sprint 05 — Shuttle foundation worktree handoff

## Shuttle UI checkpoint (uncommitted)

- `apps/web/src/shuttle-page.tsx` replaces the minimal Shuttle screen with role-gated views for Route/Subscription search and creation, billing periods, invoice/payment history, payment record/verify/reverse, private proof upload/download in the active session, settlement lifecycle, and report metrics. The interface uses confirmed API endpoints only; it deliberately does not present route edit, subscription lifecycle changes, Guardian linkage, standalone invoice detail, or historical proof listing because the API does not provide those operations.
- The owner reported isolated Windows `novo_test` evidence on 3 Nov 2026: eight migrations current, 99/99 API tests and 48 security/integration tests PASS. Those results cover backend work at that checkpoint; they are not a browser E2E result for this UI.
- This session observed API non-database unit tests 51/51 PASS, API build/lint PASS, Web build/lint PASS, and Web tests 19/19 PASS. No PostgreSQL call, seed, reset, staging, or production access occurred. FR-007 remains partial; MED-01 remains OPEN.
- Browser-integration correction: the Shuttle UI previously treated `SUPER_ADMIN` as outside the invoice-read list even though server `requireRoles` delegates that role to all defined roles. `hasRole` now mirrors the server delegation map, and an isolated API regression for same-tenant `SUPER_ADMIN` invoice reads was added. It type-checks but remains **NOT RUN** against PostgreSQL in this environment. The simultaneous 500-style failures on Subscription/Billing/FinancialConfig/Settlement/Report are not caused by empty data or missing configuration: their handlers return empty/null contracts. The common dependency is migration `202611020008_shuttle_end_to_end`; confirm the development `novo` schema/version and server log in the local Windows environment before claiming that environment blocker resolved.
- Shuttle correction checkpoint (uncommitted): `POST /shuttle/subscriptions/:id/cancel` and `POST /billing/invoices/:id/void` are tenant-scoped, CSRF/RBAC-protected serializable corrections with mandatory reason and atomic AuditLog. Cancellation preserves historical invoices but blocks future ad-hoc invoices; invoice void is rejected when any Payment exists and explicitly distinguishes a settlement allocation. Repeated correction requests are no-op `200` responses and do not duplicate audit events. Shuttle reporting excludes `VOID` invoices and related payments. New database integration scenarios are written but **NOT RUN** here; no development `novo` data was changed.
- Data-integrity follow-up: do not add a partial unique active-subscription index until the three known historical duplicates are remediated and a preflight confirms every active row has exactly one rider key. Proposed future constraint: a tenant/route/rider partial unique index for `status = 'ACTIVE'`, using the agreed canonical rider identity. It must ship as a reviewed migration after backup and isolated migration-harness evidence, not as an ad-hoc development change.
- Active-subscription hardening checkpoint (uncommitted): owner reports the historical correction is complete. Migration `202611040009_shuttle_active_subscription_uniqueness` now defines separate active-member and active-student PostgreSQL partial unique indexes. The server keeps the existing XOR input validation and serializable retry, and maps only P2002 errors naming these indexes to `DUPLICATE_ACTIVE_SUBSCRIPTION`; other unique violations still use `DUPLICATE_RECORD`. New API/direct-database regressions are written but **NOT RUN** after adding this migration because this session cannot access a disposable PostgreSQL server. Do not apply the migration to `novo` until a read-only identity preflight and a fresh backup are approved.

- Current branch/baseline: `codex/sprint-05-planning` from merged Sprint 04 baseline `a9479c8d6f257e54a74e78affb09b884d5f946ba`. This Sprint 05 checkpoint is deliberately **uncommitted**: user approval is required before any commit, push, PR, merge, or deployment.
- Changed source: the existing Shuttle Route, Subscription, Invoice, and Payment writes now use one serializable transaction with their AuditLog write. Route and subscription reads accept tenant-scoped search/filter/pagination; subscription creation rejects an end date before its start date and unavailable cross-tenant/inactive dependencies. Payment recording has a domain-specific serialization-conflict response and keeps its existing overpayment guard.
- New integration scenarios cover CSRF/RBAC and tenant-scoped Route reads, subscription dates/foreign routes, Route/Subscription/Invoice/Payment audit rollback, and concurrent payment overpayment. They are in the established `security.integration.test.ts` harness, which refuses any database except `novo_ci` or `novo_test` with `NODE_ENV=test`.
- Observed local checks for this worktree: Prisma validate/generate PASS; workspace build/lint PASS; API non-database tests PASS (48/48, including the focused serializable-transaction suite 7/7); Contracts tests PASS (3/3); Web tests PASS (13/13); `git diff --check` PASS. Docker/PostgreSQL access was denied in this environment, so the Shuttle PostgreSQL suite is **BLOCKED LOCALLY**, not passed. No database was modified.
- `SPRINT05_BUSINESS_DECISIONS.md` records seven proposed decisions that must be confirmed before billing-period, proration, vendor/share, correction/refund, finance-RBAC, generic-model migration, or payment-proof behavior is added. The proposals have no active transaction effect.
- FR-007 remains **partial**. MED-01 scheduled structured import-preview retention purge remains **OPEN** before real-personal-data production use. All 86 requirement IDs, including 42 Side Quests, remain tracked without promotion.

# Sprint 04 — final acceptance handoff

- Branch/source checkpoint: `codex/sprint-04-store-pos-inventory` at `41c509b39e9b32297b4314586d8e0023923864fe`.
- HIGH-01 and HIGH-02A/B are CLOSED with recorded hosted CI evidence. Store inventory idempotency is implemented in migration `202610290007_store_inventory_idempotency`.
- Final validation evidence on 2026-11-02: Prisma validate/generate, API/Web builds, API/Web/Contracts type checks, Store/API non-database tests (47/47), Contracts tests (3/3), Web tests (13/13), security integration (35/35), and the legacy SKU migration harness passed. PostgreSQL work ran only through isolated `novo_test`.
- Owner-provided staging evidence records `41c509b` deployed, seven applied migrations, health 200, Prisma-backed invalid-session validation, backup/restore verification, and no residual synthetic tenant/movement data. This session did not alter staging.
- PR #4 is OPEN, non-draft, MERGEABLE/CLEAN at `41c509b`, with five listed checks SUCCESS. `reviewDecision` is empty; see `SPRINT04_FINAL_ACCEPTANCE.md` for the review checklist. Do not merge automatically.
- FR-006 remains **partial** across the 86-requirement roadmap; MED-01 is staging-verified but remains production-operations OPEN before real personal-data processing.
# CODEX Handoff — Sprint 03 PR #3 final XLSX hardening

## Git state

- Repository: `RadenAlta/NOVO-Business-Centre` (private).
- Branch: `codex/sprint-03-master-data-import`; base `main`: `671f049`; existing PR: #3.
- Latest pushed baseline: `28fa14a`, with PR #3 GitHub Actions reported **4/4 PASS** by the review request.
- Current tree changes HIGH-06 and HIGH-07 only. They are not committed or pushed from this environment because Git cannot create `.git/index.lock`.

## Sprint 03 review and hardening state

| Finding | State | Evidence / boundary |
| --- | --- | --- |
| HIGH-03 eligible membership picker | CLOSED at `28fa14a` | Server filters active same-tenant teachers/employees before search/paging; PostgreSQL regression covers 150 students. |
| HIGH-04 XLSX formulas/external content | CLOSED at `28fa14a` | Hosted baseline tests reject external worksheet links and formulas outside the import region. |
| HIGH-05 membership/audit atomicity | CLOSED at `28fa14a` | Hosted trigger-failure regression proves creation/status and audit roll back together. |
| HIGH-06 ZIP inflation | code fixed; hosted CI pending | Decompression output is bounded; actual entry size must equal central-directory size; actual aggregate output is capped before ExcelJS. |
| HIGH-07 relationship XML bypass | code fixed; hosted CI pending | Bounded SAX parser checks every `.rels`, including `_rels/.rels`; it decodes attributes, rejects external mode/DTD/malformed or oversized XML, and limits relationship count. |
| MED-01 preview retention purge | **OPEN** | Required before production processing of personal data; raw XLSX bytes are not persisted. |
| MED-02 template examples | CLOSED at `28fa14a` | Examples are in `Instructions`, never in importable data rows. |
| MED-03 SIMS activation ownership | CLOSED at `28fa14a` | Manual activation changes for SIMS-owned identities are denied. |
| FR-003 delete | documented | Soft deactivation is the non-destructive Sprint 03 delete operation, preserving history. |

## Validation record for current working set

| Check | Status | Observed result |
| --- | --- | --- |
| Contracts/API/Web TypeScript checks | PASS | Direct TypeScript checks for contracts, API and Web completed without errors. |
| Production Web build | PASS | Vite completed production build (1,735 modules transformed). |
| API unit/security parser tests | PASS | `lib.test.ts` + `master-data-import.test.ts`: 14/14 tests passed. Parser coverage includes metadata falsification, bounded relationship XML, encoded root external mode, DTD rejection, safe internal relation, external hyperlink and formula. |
| Contracts/Web tests | PASS | 16/16 tests passed across contracts and Web. |
| Prisma schema validation | PASS | `prisma validate --schema apps/api/prisma/schema.prisma` passed with a local disposable URL supplied only for schema validation. |
| `pnpm build`, `pnpm lint`, full workspace `pnpm test` | BLOCKED locally | pnpm attempts to register the workspace using a project-store symlink; this managed environment rejects it with `EPERM`. Direct equivalent non-database checks above passed. |
| Local PostgreSQL integration | BLOCKED locally | Docker and a disposable PostgreSQL runtime are unavailable. |
| New hosted GitHub Actions | pending | The reported 4/4 pass belongs to `28fa14a`, before HIGH-06/HIGH-07. |

## Traceability and next action

All 86 IDs remain tracked: 14 FR, 10 NFR, 20 Main Quest and 42 Side Quest. No status is promoted to `verified` from these local checks. The next safe action is to commit/push this exact hardening set and wait for all four PR #3 checks, including migration and PostgreSQL integration.

**Recommendation: REQUEST CHANGES** until that CI run succeeds. Do not merge or start Sprint 04.

## CP6-AI-DS-01 handoff — activity dataset and model foundation

- New ML-only paths: `services/ml/app/activity_dataset.py`, `services/ml/app/activity_training.py`, `services/ml/scripts/train_activity_models.py`, and focused dataset/training tests. Existing intent, demand, and RAG modules remain separate.
- The dataset generator is deterministic (`seed=20261105`), synthetic-only, de-identified, class-balanced by construction, and has fixed template-family grouping across train/validation/test. The validation guard rejects invalid fields, personal-contact-like text, duplicate IDs/notes, cross-split template reuse, and high-overlap near duplicates.
- Training compares TF-IDF + Logistic Regression with TF-IDF + LinearSVC using validation macro-F1; it reports macro-F1, per-class precision/recall/F1, confusion matrices, error analysis, seed, dataset hash, label version, and caveats. Artifacts are generated only into an explicit local model directory.
- FastAPI now has a source-level `POST /v1/activity-category/predict` contract. It accepts a de-identified note and returns a suggestion plus version metadata; a LinearSVC decision score is not represented as a probability.
- Observed local validation for CP6: `git diff --check` PASS. Python compile/test/training are **BLOCKED LOCALLY** because the only resolved executable is an inaccessible Windows Store launcher. No database, migration, or cloud service was touched. Requirement statuses remain partial and MED-01 remains OPEN.

### CP6-AI-DS-01B runtime correction

- Owner-provided `services/ml/.venv` was available in the workspace and Python 3.12.13 was used. `compileall` passed; activity dataset tests passed 8/8 and activity training tests passed 3/3.
- Training with seed `20261105` wrote local, uncommitted artifacts below `services/ml/models/`: `activity_category.joblib` and `activity_category_evaluation.json`. Logistic Regression was selected with validation macro-F1 `0.281250` and held-out macro-F1 `0.250000`, with 15 held-out errors. Treat this as an explicit quality failure for F4 integration, not a model success claim.
- A combined legacy ML pytest command did not conclude within this session's terminal wall limit while an existing RAG test was still running. No full-suite PASS is claimed; re-run it in normal Windows PowerShell before a review/commit.
## CP6-AI-DS-02 handoff — protected F4 suggestion integration (uncommitted)

- CP6-specific additions are the F4 final-artifact loader, stable FastAPI schema, protected Express proxy, API regression scenarios, React suggestion/draft component, its web view-model tests, API contract update, and `CP6_AI_DS_02_INTEGRATION_EVIDENCE.md`.
- Do not claim runtime acceptance yet. The observed checks are API build/lint, Web build, 22 Web tests, focused 20 ML tests, direct final-artifact smoke, and `git diff --check`; PostgreSQL integration and browser E2E are not run because this session could not identify an approved disposable database.
- Before review/commit, use only an explicit `novo_test`/`novo_ci` target for `pnpm --filter @novo/api test`, run FastAPI with `NOVO_ACTIVITY_MODEL_DIR=./models/activity_category_v02_final`, then execute authenticated browser coverage. Do not use `novo`, staging, Supabase, Render, or a fallback artifact.
- F4 remains suggestion-only, `PARTIAL`, and synthetic-data-limited. MED-01 remains OPEN.
# CP1-B2B-07A

See [activity management handoff](CP1-B2B-07A.md) for the source changes, approval record, and pending disposable QA steps. Do not refresh the previous acceptance manifest without review of the protected app.ts delta.
CP1-B2B-07B adds reviewed QA preparation and executable tests. Migration 012, PostgreSQL mutation and browser execution remain pending separate approval. See [07B report](CP1-B2B-07B.md).
