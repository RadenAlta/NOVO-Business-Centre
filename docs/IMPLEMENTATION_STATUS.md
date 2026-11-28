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

# Current feature delivery — 20 November 2026

FR-009 Catering source workflow now extends preserved legacy orders with vendor/package/period/participant management, configurable exact fee invoicing, partial receipts, immutable snapshots/history and fee-only reconciliation. Migration013 is prepared, not applied; real QA persistence/concurrency remains **PENDING** (Docker denied). Auth/CSRF, explicit module RBAC, tenant-composite keys and audited serializable transactions are implemented. FR-009 and supporting FU/SQ remain partial; see [current feature record](FEATURE_DELIVERY.md). F5 implementation is preserved unchanged.

## Prior F5 delivery — 19 November 2026

F5 activity insights now has a protected API, server-derived tenant aggregates, gated proprietary adapter with honest fallback, atomic AiInteraction/audit persistence, recent-history API and dashboard UI. API/provider mock tests24/24 and Web regressions25/25PASS; API/Web/Contracts typechecks and builds PASS; actual compiled API/Web loopback smoke PASS without database access. GE-05 and full end-to-end persistence remain **partial**, pending authorized QA/provider execution. Docker access is denied here. See [concise feature record](FEATURE_DELIVERY.md). Browser harness/Protocol3 is deferred; old evidence/manifests remain historical and are not refreshed.

The sections below are prior checkpoint records, not the current environment summary.

# Sprint 03 — Master Data, Excel Import & Membership Status

**Audit date:** 27 October 2026
**Branch:** `codex/sprint-03-master-data-import`
**Audit boundary:** Sprint 03 baseline `28fa14a` against `main` `671f049`, owner-reported PR #3 CI 4/4 pass for that baseline, and the uncommitted HIGH-06/HIGH-07 hardening audited locally on 27 October 2026. The hosted API/Web job uses disposable PostgreSQL, applies committed migrations, then runs build, all workspace tests, and lint. The new hardening still requires its own hosted run; this is not full browser E2E, production deployment, or security certification.

## Status convention

Only four statuses are used: `not-started`, `partial`, `verified`, and `blocked`. `verified` requires an observed working behavior and a documented passing test. No end-to-end product requirement is marked `verified` in this sprint: the owner-reported CI passed, but it does not establish complete runtime behavior for each requirement.

| Status | Count | Meaning in this audit |
| --- | ---: | --- |
| verified | 0 | Executed behavior and passing test observed |
| partial | 71 | Source or limited implementation observed, but behavior is not fully verified |
| blocked | 6 | Required environment/deployment/runtime proof unavailable |
| not-started | 9 | No qualifying implementation/evidence observed |
| **Total** | **86** | **14 FR + 10 NFR + 20 Main Quest + 42 Side Quest** |

## Functional requirements (14)

| ID | Area/track | Requirement | Status | Audit evidence / blocker |
| --- | --- | --- | --- | --- |
| FR-001 | Authentication | Login/logout dan session persisten | partial | Hosted PostgreSQL security tests passed in CI for opaque 256-bit HttpOnly cookie, stable CSRF, session hashing, expiry/revocation and replay; browser E2E and production configuration remain unverified. |
| FR-002 | RBAC | Validasi role/permission & business-unit scope di server | partial | Hosted PostgreSQL tests passed current-role, inactive-account and cross-tenant negative cases; full business-unit permission matrix and production threat review remain unverified. |
| FR-003 | Master Data | CRUD Student/Teacher/Employee | partial | Tenant-scoped CRUD/status/search/filter/pagination plus identifier normalization and SIMS protection are implemented. Hosted CI covered its PostgreSQL security scenarios; browser E2E remains unverified. |
| FR-004 | Master Data Excel | Download template + impor Excel | partial | Exact XLSX template, bounded ZIP expansion/relationship policy, formula safeguards, actor/tenant-bound expiry, serializable one-use commit and concurrency tests are implemented. HIGH-06/HIGH-07 have local parser tests but require hosted CI for this working set. Raw XLSX bytes are not persisted; scheduled structured-preview cleanup remains MED-01 OPEN. |
| FR-005 | Membership | Cooperative membership & eligibility | partial | Creation and reactivation require an active same-tenant teacher or employee; students, inactive/foreign identities and duplicates are denied. Status changes are admin-only, CSRF-protected and audited. Legacy unlinked members remain historical but ineligible. |
| FR-006 | SO Store | POS, inventory, payment, receipt, history, stock movement | partial | Store backend, migration `202610290007_store_inventory_idempotency`, and security/inventory PostgreSQL scenarios exist. Owner-provided evidence covers isolated `novo_test`, seven migrations, 35/35 security integration tests, SKU migration harness PASS, deployed `41c509b`, and PR #4 clean checks. Requirement remains partial within the 86-requirement roadmap; authenticated staging E2E is not claimed. |
| FR-007 | SO Shuttle | Subscription, billing, payment, settlement, reporting | partial | Uncommitted Sprint 05 code implements tenant-scoped route/subscription search and creation, safe subscription cancellation, billing periods, proration/generate/finalize, payment record/verify/reverse, guarded invoice void, share configuration, settlement lifecycle, reporting, and private Payment-proof upload/download. Cancellation/void source and PostgreSQL regression scenarios exist for CSRF, RBAC, tenant isolation, concurrent replay, payment/settlement integrity, audit rollback, and VOID-dashboard exclusion, but the new scenarios have not run against an isolated database in this session. Owner-provided Windows evidence (3 Nov 2026) records the earlier `novo_test` 99/99 API PASS and 48 security/integration scenarios. Browser E2E, independent acceptance audit, missing route/subscription/guardian/attachment-list APIs, database-level active-duplicate constraint after historical-data remediation, and policy confirmation remain open; no completeness claim is made. |

Sprint 05 active-subscription hardening adds migration `202611040009_shuttle_active_subscription_uniqueness`, with separate PostgreSQL partial unique indexes for active member and student riders. Historical correction is owner-reported complete (one ACTIVE, two CANCELLED subscriptions; duplicate-active groups zero), but this session could not reach PostgreSQL to independently audit null/dual rider identity records or apply the migration on `novo_test`. The migration and its direct-database uniqueness regressions remain **NOT RUN** after this worktree change. FR-007 remains `partial`; MED-01 remains `OPEN`.

CP5-API-02 adds a provisional whole-Rupiah Shuttle money boundary: financial inputs are integer-only and bounded; payment balance, invoice status, settlement splits, and Shuttle reporting use exact `BigInt` arithmetic over persisted Decimal strings before safe JSON conversion. Unit and HTTP regression scenarios are added, but the new database-backed scenario is not promoted beyond `partial` until rerun on an explicitly verified disposable `novo_test` database. FR-007 remains `partial`; MED-01 remains `OPEN`.

CP5-UI-02 adds a **PROVISIONAL** tenant-scoped Cashier collectible-invoice selection contract rather than broadening Cashier access to the finance invoice list. It returns minimal selection metadata only and accounts for both `RECORDED` and `VERIFIED` payment commitments; payment recording now rejects an amount exceeding the remaining committed capacity. New PostgreSQL security/concurrency regressions are written but **NOT RUN** in this session because the disposable Docker target cannot be verified here. PIC/business approval and browser E2E remain required; FR-007 stays `partial` and MED-01 stays `OPEN`.
| FR-008 | Attachments | Upload/download persisten terotorisasi | partial | CI integration suite exercised a credentialed CSRF/origin-protected multipart upload; signature/hash and tenant-scoped download source exists. Production object storage, malware scanning, and end-to-end authorization remain unverified. |
| FR-009 | SO Catering | Vendor, paket, peserta, fee, invoice, payment, rekonsiliasi | partial | Static audit: `app.ts` catering order creation/status paths and CateringPage exist; vendor/package/reconciliation flows remain incomplete. |
| FR-010 | SO Funding | Kategori/akun/tabungan, ledger, saldo, restricted fund | partial | Static audit: `app.ts` savings-account and append-only ledger-entry routes exist; category/restricted-fund/reconciliation flows remain incomplete. |
| FR-011 | SO Financing | PR, approval, procurement, HPP, BAST, receivable, payment | partial | Static audit: `app.ts` financing application/receivable routes and FinancingPage exist; procurement/HPP/BAST lifecycle remains incomplete. |
| FR-012 | SIMS API | Sinkronisasi master data melalui API | not-started | No SIMS sync adapter or sync-failure test was observed in this audit. |
| FR-013 | Reporting Core | Laporan lintas unit dari data persisten | partial | Static audit: `app.ts` dashboard aggregation and the reporting/dashboard surfaces exist; no persistent-data reporting test. |
| FR-014 | Backup/Restore | Backup/restore data & attachment | not-started | No executed backup/restore drill or evidence was found. |

## Non-functional requirements (10)

| ID | Area/track | Requirement | Status | Audit evidence / blocker |
| --- | --- | --- | --- | --- |
| NFR-001 | Persistence | Data production tetap setelah restart/redeploy | blocked | Blocked: no PostgreSQL/Docker runtime available to prove persistence after restart. |
| NFR-002 | Availability | NOVO tetap bekerja dengan data hasil sinkronisasi saat SIMS tidak tersedia | not-started | No offline/SIMS-unavailable graceful-degradation test observed. |
| NFR-003 | Security | Cegah privilege escalation melalui header/client | partial | Source rejects bearer-only/altered/revoked/expired sessions, checks fresh role/account/tenant state, uses stable CSRF/origin enforcement, scopes/removes React Query cache per principal, and retains UI state on unconfirmed logout. Disposable PostgreSQL migration/integration checks passed on hosted CI; browser E2E and production threat review remain pending. |
| NFR-004 | Auditability | Histori transaksi & perubahan penting terlacak | partial | Static audit: `apps/api/src/audit.ts`, AuditLog schema and mutation audit calls exist; no persistence/query audit test. |
| NFR-005 | Usability | Tidak ada blank screen; error/empty/denied state | partial | Static validation/error envelopes and UI message paths observed; end-to-end usability test absent. |
| NFR-006 | Performance | Kasir/list utama responsif | blocked | Blocked: no load/performance environment or measurement was available. |
| NFR-007 | Maintainability | Domain modular, kontrak jelas | partial | Static layers are separated; GitHub CI monorepo build passed on `91b0a23`, while local sandbox installation and broader maintainability verification remain blocked. |
| NFR-008 | Deployability | Deploy VPS sekolah dengan lingkungan terpisah | blocked | Blocked: no deployed environment, monitoring or recovery exercise was available. |
| NFR-009 | Backup | DB dan lampiran memiliki prosedur backup/restore | not-started | No database-and-attachment backup/restore procedure, script, or drill was observed. |
| NFR-010 | Browser | Akses desktop/laptop dan navigasi mobile tak rusak | partial | Static audit: responsive navigation/layout source exists in `apps/web/src/App.tsx` and `styles.css`; no browser/device test. |

## Main Quest (20)

| ID | Area/track | Requirement | Status | Audit evidence / blocker |
| --- | --- | --- | --- | --- |
| FU-01 | Full-Stack | Menyelesaikan satu masalah UMKM yang jelas untuk pengguna yang spesifik. | partial | Static documentation/source maps NOVO to cooperative business-centre workflows. |
| FU-02 | Full-Stack | Memiliki minimal 2 fitur utama yang menjawab masalah tersebut. | partial | Static audit observes several core business modules, not runtime-verified. |
| FU-03 | Full-Stack | Memberikan hasil yang sesuai dengan aksi atau input pengguna. | partial | Source mutations and form flows are present; browser result state was not exercised. |
| FU-04 | Full-Stack | Memberi tanda yang jelas saat aksi berhasil, gagal, atau sedang diproses. | partial | Static loading/error UI patterns observed; no browser usability verification. |
| FU-05 | Full-Stack | Mudah digunakan pelaku UMKM dengan panduan yang jelas. | partial | README and labeled screens exist; no independent usability test. |
| FU-06 | Full-Stack | Dapat diakses publik secara online melalui browser, termasuk di ponsel. | blocked | Blocked: no public deployment is configured or testable in this workspace. |
| GE-01 | Gen AI | Menjelaskan permasalahan yang mau diselesaikan oleh model yang akan dibuat di README | partial | README/data-problem documentation exists; model-problem narrative was not independently reviewed. |
| GE-02 | Gen AI | Membangun model AI yang disesuaikan dengan keadaan data yang disediakan oleh tim Data Science. | partial | Original TF-IDF classifier training code exists; training was not executed in this environment. |
| GE-03 | Gen AI | Menerapkan tahapan preprocessing data sebelum digunakan oleh model AI. | partial | Static preprocessing via TF-IDF/validation observed; no training execution proof. |
| GE-04 | Gen AI | Diperbolehkan menggunakan API data publik, sumber data, dataset, library, maupun data pribadi apa pun, dengan mencantumkan sumber setiap item yang digunakan di README. | partial | Synthetic corpus/source documentation exists; source/runtime evaluation not run. |
| GE-05 | Gen AI | Membangun fitur tambahan generatif AI yang memanfaatkan API model proprietary seperti ChatGPT, Gemini, dll. | partial | Optional provider-based assistant code exists; provider/key path not configured. |
| GE-06 | Gen AI | Membandingkan minimal 2 model atau konfigurasi dengan metrik yang sama, lalu menuliskan tabel perbandingan dan alasan pemilihan model terbaik di README. | partial | Logistic Regression versus LinearSVC evaluation code exists; results not regenerated. |
| GE-07 | Gen AI | Bekerja sama dengan anggota tim dari Full-stack dalam mengembangkan REST API menggunakan FastAPI atau Flask untuk melakukan serving model AI yang dapat diakses secara online oleh back-end aplikasi. | partial | FastAPI endpoints exist in `services/ml/app/main.py`; `compileall` passed on 25 October 2026, but service runtime is unverified because dependencies are not installed locally. |
| DA-01 | Data Science | Mengidentifikasi dan menganalisis bersama tim masalah UMKM yang akan diselesaikan dan menjelaskan peran data dalam solusi tersebut. | partial | Data-problem documentation and dashboard code exist; no dashboard runtime. |
| DA-02 | Data Science | Merumuskan pertanyaan bisnis yang dapat dijawab melalui analisis data. | partial | Static KPIs/questions observed in dashboard/source documentation. |
| DA-03 | Data Science | Melakukan seluruh tahapan pengolahan data (data wrangling). | partial | CSV validation and transformations are present in source; unexecuted. |
| DA-04 | Data Science | Mengolah dan menganalisis data untuk menjawab pertanyaan bisnis, disertai penjelasan proses dan hasilnya. | partial | Dashboard computations and filters are present in source; unexecuted. |
| DA-05 | Data Science | Menyajikan temuan dan rekomendasi yang mudah dipahami serta relevan dengan solusi tim. | partial | Static indicators exist; no observed finding/recommendation based on a real run. |
| DA-06 | Data Science | Menyediakan data atau hasil analisis dalam bentuk yang dapat digunakan oleh anggota tim lain, disertai penjelasan cara penggunaannya. | partial | CSV upload/dashboard sharing surface exists; no hosted or runtime proof. |
| DA-07 | Data Science | Memeriksa ketepatan data dan hasil analisis sebelum digunakan dalam solusi akhir. | partial | Input validation/source disclosure exists; no data-quality verification execution. |

## Side Quest (42)

| ID | Area/track | Requirement | Status | Audit evidence / blocker |
| --- | --- | --- | --- | --- |
| SQ-01 | Full-Stack | Front-end dan Back-end dibangun terpisah (decoupled) dan saling terhubung memalui networking call | partial | Vite client and Express API remain separate; credentialed cookie fetch includes cancellation signals, protected cache keys include tenant/user/role, and cache removal occurs on account change/unauthentication. Browser end-to-end flow remains unverified. |
| SQ-02 | Full-Stack | Front-end dibangun dengan module bundler (seperti Vite atau Webpack) | partial | Vite configuration/package exists and GitHub CI monorepo build passed on `91b0a23`; deployed/browser behavior remains unverified. |
| SQ-03 | Full-Stack | Back-end dibangun dengan Express dan URL API sesuai konvensi (misal: /api/v1/resource) | partial | Express `/api/v1` authentication/origin/CSRF negative cases passed in hosted CI; broader feature-route coverage and browser E2E remain pending. |
| SQ-04 | Full-Stack | Antarmuka menggunakan CSS framework dan UI component modern | partial | Responsive CSS/UI source exists; visual browser review not run. |
| SQ-05 | Full-Stack | Networking calls menggunakan Axios | not-started | Client uses native fetch rather than the checklist's Axios target. |
| SQ-06 | Full-Stack | Data tersimpan secara persisten. | blocked | `UserSession` migrations and disposable PostgreSQL integration passed in hosted CI, but persistence across production restarts/redeploy remains unverified. |
| SQ-07 | Full-Stack | Layanan Gen AI diakses melalui Backend, bukan langsung dari Frontend. | partial | Server-side AI route code exists; provider integration not configured/executed. |
| SQ-08 | Full-Stack | Hasil tim Data Science (dasbor, prediksi, atau rekomendasi) tampil pada fitur yang relevan. | partial | Demand-prediction integration source exists; no running ML/API proof. |
| SQ-09 | Full-Stack | Riwayat hasil layanan Gen AI tersimpan di database. | partial | AiInteraction persistence model/path exists; migration/runtime unverified. |
| SQ-10 | Full-Stack | Backend memvalidasi data menggunakan schema validation (seperti Joi). | partial | Zod request validation remains present; selected session/CSRF/origin negative tests passed in hosted CI, but full route input validation coverage remains pending. |
| SQ-11 | Full-Stack | Menangani kegagalan aplikasi maupun layanan Gen AI dan Data Science dengan pesan yang jelas. | partial | Error envelopes cover unauthenticated/CSRF/origin cases; failed server/network logout now retains state and shows retry guidance. Web unit and API integration tests passed in hosted CI; browser E2E error UX remains unverified. |
| SQ-12 | Full-Stack | Mockup dibuat sebelum pengembangan. | not-started | No pre-development mockup evidence is asserted. |
| SQ-13 | Full-Stack | Antarmuka responsif dengan keputusan desain yang jelas, bukan sekadar mengikuti template umum. | partial | Responsive breakpoints/source patterns observed; no device test. |
| SQ-14 | Full-Stack | Riwayat kode dikelola dengan Git dan GitHub (atau layanan sejenis). | partial | Git history, remote branch, and PR #1 are evidenced by owner GitHub CLI output; team collaboration/review process remains unverified. |
| SQ-15 | Full-Stack | Kontrak API atau format data disepakati dengan tim Gen AI dan Data Science sebelum pengembangan. | partial | Written API contract exists; no independent agreement record. |
| SQ-16 | Full-Stack | Aplikasi di-deploy ke layanan gratis atau free tier (seperti Netlify, Render, Neon, atau Cloudflare Pages). | blocked | Blocked: no free-tier deployment is available to verify. |
| SQ-17 | Gen AI | Memeriksa keseimbangan jumlah data antarkelas pada dataset dari tim Data Science dan menanganinya JIKA tidak seimbang, lalu menjelaskan penanganannya di README. | partial | Synthetic intent corpus/class-balance logic exists; training not executed. |
| SQ-18 | Gen AI | Menerapkan teknik untuk meningkatkan kinerja model, seperti augmentasi data atau penyetelan hyperparameter, lalu menuliskan pengaruhnya terhadap hasil model di README. | not-started | No tuning experiment or comparison evidence was observed. |
| SQ-19 | Gen AI | Menguji model menggunakan data uji yang disisihkan dengan metrik yang sesuai dengan jenis tugasnya, seperti F1-score untuk klasifikasi atau precision@k untuk rekomendasi, lalu menuliskan hasilnya di README. | partial | Held-out metric code exists; metrics not regenerated in this sprint. |
| SQ-20 | Gen AI | Melatih model tambahan yang melengkapi solusi, misalnya model klasifikasi sentimen ulasan pelanggan dengan minimal 2 kelas, yaitu positif dan negatif. Hasilnya dapat ditampilkan di aplikasi web tim atau di dasbor tim Data Science. | partial | Demand regressor complements intent classifier in source. |
| SQ-21 | Gen AI | Membangun sistem RAG yang terdiri dari model generation (API proprietary atau SLM/LLM open-source yang di-host lokal), model embedding, dan vector database (ChromaDB, FAISS, Pinecone, Weaviate). | partial | RAG/vector-db source and fallback tests exist; GitHub CI ML pytest passed on `91b0a23`, but full embedding-backed Chroma retrieval and provider generation remain unverified. |
| SQ-22 | Gen AI | Menjadikan model AI yang dilatih di Main Quest sebagai model klasifikasi intent dengan minimal 4 intent, seperti tanya produk, pemesanan, keluhan, dan lainnya. Hasil klasifikasi dipakai untuk mengarahkan pertanyaan ke alur yang sesuai, misalnya pertanyaan produk dijawab oleh sistem RAG dan keluhan diteruskan ke pemilik usaha. | partial | At least four intent routes are present in source; endpoint untested. |
| SQ-23 | Gen AI | Menyusun prompt terstruktur (template, few-shot) agar hasil konsisten dengan gaya bahasa usaha. | partial | Structured prompt construction is present in server-side AI code. |
| SQ-24 | Gen AI | Membatasi chatbot agar menolak pertanyaan di luar konteks usaha dengan sopan, lalu mengujinya menggunakan minimal 10 pertanyaan di luar konteks dan menuliskan hasilnya di README. | not-started | No ten-question out-of-scope/refusal test suite observed. |
| SQ-25 | Gen AI | Menyepakati kontrak API bersama tim Full-stack, meliputi endpoint, format request/response, dan kode error, sebelum pengembangan dimulai. | partial | Written API contract exists; no independent agreement record. |
| SQ-26 | Gen AI | Menangani input yang tidak valid dan kegagalan layanan AI, termasuk saat API model generatif lambat atau mencapai batas kuota gratis, dengan pesan yang jelas bagi pengguna. | partial | Validation/provider-error handling is present statically; not executed. |
| SQ-27 | Gen AI | Mengintegrasikan solusi ke kanal yang dipakai UMKM, seperti Telegram atau WhatsApp. Untuk WhatsApp, tim dapat menggunakan nomor uji gratis dari WhatsApp Cloud API. | not-started | No WhatsApp or Telegram channel integration observed. |
| SQ-28 | Gen AI | Menyediakan dokumentasi API yang dapat dicoba langsung, seperti Swagger atau OpenAPI. | partial | FastAPI `/docs` route exists and ML source compiles; service startup remains unverified because dependencies are unavailable locally. |
| SQ-29 | Data Science | Mengembangkan dasbor interaktif menggunakan Streamlit atau teknologi visualisasi lain yang sesuai. | partial | Streamlit dashboard source exists; not executed. |
| SQ-30 | Data Science | Menampilkan indikator bisnis dan menyediakan filter yang relevan untuk membantu pengguna memahami kondisi bisnis. | partial | Dashboard KPI/filter source exists; not executed. |
| SQ-31 | Data Science | Menyediakan pembaruan data melalui unggahan file atau koneksi ke sumber data. | partial | CSV refresh/upload source exists; not executed. |
| SQ-32 | Data Science | Memprioritaskan penggunaan data primer yang diperoleh langsung dari UMKM. Jika data primer tidak tersedia atau belum mencukupi, boleh menggunakan data dummy atau data publik yang sesuai dengan karakteristik data asli. | partial | Synthetic data labeling/source-selection patterns exist in source. |
| SQ-33 | Data Science | Mengintegrasikan dasbor ke aplikasi web bersama tim Full-stack. | partial | Web dashboard link/integration code exists; no authenticated runtime check. |
| SQ-34 | Data Science | Menyepakati kebutuhan dan format data bersama tim Gen AI. Jika data primer tidak mencukupi, boleh menggunakan  data dummy atau data publik. Penggunaan data dummy atau data publik harus diberi label yang jelas, disertai penjelasan sumber atau cara pembuatannya serta keterbatasan penggunaannya. | partial | Data dictionary/contract exists; no independent agreement record. |
| SQ-35 | Data Science | Melakukan pelabelan, transformasi, atau feature engineering sesuai kebutuhan model. | partial | Labeling/features code exists; no executed data pipeline. |
| SQ-36 | Data Science | Menyusun kamus data (data dictionary) atau penjelasan isi dataset agar mudah digunakan. | partial | Dashboard data dictionary exists in repository. |
| SQ-37 | Data Science | Menyiapkan pembagian data yang sesuai untuk training dan testing model serta mencegah kebocoran data. | partial | Train/test split logic exists; training did not execute. |
| SQ-38 | Data Science | Mengembangkan model classification, regression, forecasting, dan model lain yang sesuai kebutuhan fitur. | partial | Prediction model selection is present in source; unverified at runtime. |
| SQ-39 | Data Science | Melakukan feature engineering  dan mengevaluasi pengaruhnya terhadap kinerja model. | partial | Feature engineering exists; no ablation/performance-effect proof. |
| SQ-40 | Data Science | Menguji model pada data yang tidak digunakan untuk training dengan pembagian data dan metrik evaluasi yang sesuai. | partial | Unseen-test evaluation code exists; no fresh evaluation result. |
| SQ-41 | Data Science | Membandingkan hasil model dan menjelaskan keterbatasannya jika menguji lebih dari satu model. | partial | Two-model comparison and caveat code exists; execution is unverified. |
| SQ-42 | Data Science | Mengintegrasikan hasil prediksi ke aplikasi web bersama tim Full-stack. | partial | Prediction web card/proxy source exists; integration untested. |

## Verification evidence — GitHub CI versus local sandbox

On 25 October 2026 the repository owner provided GitHub CLI output for commit `52103320ef5904ef56ac6cf3185270a22c57534f`: **4/4 CI checks passed**. These CI results are separate from the local Codex sandbox restrictions.

| Evidence | Observation | Conclusion |
| --- | --- | --- |
| GitHub Actions `push`, run `40156431701` | `api-and-web` PASS; `ml` PASS. | 2/2 jobs passed |
| GitHub Actions `pull_request`, run `40156434593` | `api-and-web` PASS; `ml` PASS. | 2/2 jobs passed |
| API/Web CI workflow | `pnpm install --frozen-lockfile`, `pnpm db:generate`, `pnpm build`, and `pnpm test` are the configured stages. | Successful workflow, including the new Contracts/Web test baseline |
| ML CI workflow | CPU-only PyTorch verification, RAG dependency imports and `python -m pytest -q` are configured. | Successful ML CI tests; not a full embedding/provider smoke test |
| `pnpm lint` | Not included in this CI workflow. | Not verified by GitHub CI |
| Local Codex pnpm commands | Install, generate, build, test and lint blocked by pnpm store symlink `EPERM`. | Local sandbox limitation, not a CI failure |
| Local Python syntax | ML `compileall` was reported PASS by Codex. | Syntax validation only |
| Local Python pytest | Unavailable in the bundled Python runtime. | Local sandbox limitation; CI pytest passed separately |
| `docker compose config`, PostgreSQL migrations, browser E2E | Not executed with working Docker/DB/browser environments. | Unverified |
| Local Codex Git staging | `.git/index.lock` permission denied. | Owner successfully committed/pushed from Windows PowerShell |

Earlier CI failures (`pnpm` version conflict, PyTorch/CUDA disk quota, ignored build scripts, and missing Contracts Vitest files) were superseded by the passing workflows for `5210332`. New CI results after any subsequent documentation-only commit must still be checked.

## Sprint 02 security implementation and evidence boundary

- Implemented source: `UserSession` migrations, SHA-256-only opaque session persistence, stable CSRF issuance for concurrent `/me` reads, HttpOnly cookie delivery, server-side revocation/replay rejection, fresh database role/account checks, tenant comparison, and CSRF/trusted-origin middleware.
- Browser source: credentialed fetch holds only CSRF in memory, passes query cancellation signals, scopes protected React Query keys by tenant/user/role, evicts that cache on session transitions, and preserves multipart boundaries. Failed logout stays visible/retryable until server revocation is confirmed.
- Test source: API integration covers bootstrap/session hashing, replay, bearer/tamper/expiry rejection, CSRF/origin, concurrent `/me`, multipart, RBAC and tenant isolation. Web tests cover cookie/CSRF/FormData, per-principal cache eviction and confirmed/unconfirmed logout behavior.
- CI source: `api-and-web` now starts disposable PostgreSQL 16, executes `prisma migrate deploy`, then build, tests, and typecheck lint. The previous head `2645d05` failed API/Web TypeScript build; these corrections require a fresh observed CI result before any `verified` claim.

## Current blockers and reproduce outside this sandbox

Local `pnpm install --frozen-lockfile`, Prisma generation/migration, build, test and lint remain blocked by the sandbox project-store symlink `EPERM`; Docker/PostgreSQL are also unavailable. These are environment blockers, not a conclusion about source correctness. Run the PR workflow or a normal Windows PowerShell environment with Node 24, pnpm 11 and Docker Desktop; only promote a row to `verified` after recording an observed passing command and behavior.


## Sprint 03 code-review corrections — 26 October 2026

PR #3 review found HIGH-03 through HIGH-05. The correction set adds an eligible-member server query that filters active teacher/employee records before search/pagination, rejects external XLSX relationships/hyperlinks and formulas anywhere in allowed sheets, moves synthetic examples out of the importable sheet, makes membership create/status audit-atomic, and rejects manual SIMS activation changes. FR-003 delete remains a deliberate soft-deactivation policy to preserve records and history.

Local evidence: API Master Data unit 7/7, build, lint, Prisma generation and schema validation pass. Contracts 3/3, Web 13/13 and API non-database unit 9/9 pass in the full local command. PostgreSQL integration is intentionally blocked locally without Docker and a disposable database. The temporary correction is not pushed; all HIGH findings remain pending hosted CI rather than `verified`.

MED-01 is mandatory before real personal data: add scheduled expiry cleanup for structured preview payloads. All 86 requirement IDs remain tracked; no blanket completion claim is made.

## Sprint 04 CP4-D2 — SKU integrity checkpoint

Sprint 04 final checkpoint: HIGH-02A/B are CLOSED in the defect register with hosted CI evidence. Owner-provided isolated PostgreSQL testing records 35/35 security integration PASS and a passing SKU migration harness; PR #4 is OPEN, non-draft, MERGEABLE/CLEAN with five checks SUCCESS. `reviewDecision` remains empty. FR-006 remains partial in the project-wide 86-requirement audit; see `SPRINT04_FINAL_ACCEPTANCE.md`.

## Sprint 05 Shuttle foundation checkpoint

The uncommitted Sprint 05 working tree strengthens only decision-independent FR-007 controls: route/subscription validation and paged tenant-scoped reads, atomic AuditLog writes for existing Route/Subscription/Invoice/Payment mutations, and serializable retry for existing payment recording. Prisma validate/generate, workspace build/lint, API non-database tests (48/48), Contracts (3/3), and Web (13/13) passed locally. The new PostgreSQL integration scenarios cannot execute in this environment because Docker access is denied; they remain **BLOCKED LOCALLY** pending an explicitly isolated `novo_test`/`novo_ci` run. The proposed business choices are tracked in `SPRINT05_BUSINESS_DECISIONS.md`; no billing formula, proration, share, settlement, refund, or subscriber-policy assumption has been activated. FR-007 remains `partial`, all 86 entries retain their conservative statuses, and MED-01 remains OPEN.

## CP6-AI-DS-01 activity-category foundation

Source now contains a standalone F4 dataset contract, deterministic synthetic generator, grouped leakage controls, two-candidate activity-category training pipeline, evaluation metadata, FastAPI inference schema/route, and unit-test coverage. The implementation uses no operational records and does not change financial, tenant, RBAC, or database behavior. Its evidence supports only the existing `partial` status of GE-02, GE-03, GE-06, GE-07, DA-03, DA-06, DA-07, SQ-15, SQ-17, SQ-19, SQ-34–SQ-37. Python tests and training execution are **BLOCKED LOCALLY** because `python.exe` resolves only to an inaccessible Windows Store launcher in this session. No requirement is `verified`; F4 React/Express integration, human correction, FastAPI runtime proof, F5 aggregate-bound generative summary, and MED-01 remain open.

CP6-AI-DS-01B then ran in the approved `services/ml/.venv` Python 3.12.13 environment: activity-contract tests 8/8 and activity-training tests 3/3 passed, and `compileall` passed. The reproducible synthetic run selected Logistic Regression but produced only validation macro-F1 `0.281250` and held-out macro-F1 `0.250000`; F4 remains unsuitable for UI/Express integration until the synthetic corpus and evaluation design improve. The combined legacy ML suite was not concluded because an existing RAG test exceeded this session's terminal limit; it is not treated as a regression PASS. All status rows remain conservative and MED-01 remains OPEN.
## CP6-AI-DS-02 secure F4 integration (uncommitted)

The F4 final artifact now has a fail-closed FastAPI loader and a suggestion-only Express/React path. It uses cookie session, CSRF, trusted Origin, tenant context from the server session, role enforcement, strict text/schema validation, provider timeout/schema validation, and metadata-only audit. The manual correction is explicitly browser-only draft state. API build/lint, Web build, 22 Web tests, focused 20 ML tests, and a direct final-artifact inference smoke passed; the new PostgreSQL Express security regression suite and browser E2E have **not run** because no disposable database was available in this session. Consult `CP6_AI_DS_02_INTEGRATION_EVIDENCE.md`; no requirement is promoted to `verified`, F4 remains partial, and MED-01 remains OPEN.
# CP1-B2B-07A activity management

Activity persistence, optimistic category correction, tenant-bound history and dashboard aggregates are implemented in source. Migration 012 and real PostgreSQL/browser acceptance remain pending authorized QA. See [07A handoff](CP1-B2B-07A.md).
CP1-B2B-07B adds reviewed QA preparation and executable tests. Migration 012, PostgreSQL mutation and browser execution remain pending separate approval. See [07B report](CP1-B2B-07B.md).
