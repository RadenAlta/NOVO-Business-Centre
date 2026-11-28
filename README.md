# NOVO Business Centre

Greenfield multi-tenant operations platform for a school cooperative and its business units:

- SO Store: catalog, stock movements, POS sales and low-stock reporting
- Shuttle: routes, subscriptions, invoices, payments and settlement records
- Catering: orders and fulfilment status
- Funding: member savings accounts and an append-only ledger
- Financing: applications, procurement records, receivable schedules and payment status
- Master data: tenants, cooperative members, users, roles, attachments and audit logs

The implementation is intentionally separate from any assessment submission. It must not be represented as entirely participant-authored capstone work. Use it transparently for learning, review, or as an independent product implementation.

## Architecture

```text
apps/web        React + Vite responsive operations UI
apps/api        Express + TypeScript REST API, Prisma and PostgreSQL
apps/dashboard  Streamlit business-data dashboard
services/ml     FastAPI model service: trained intent + demand models
packages/contracts Shared API contracts and quest traceability
```

## Quick start

1. Install Node 22+ and Python 3.11+.
2. Copy `.env.example` to `.env` and set a unique `JWT_SECRET`.
3. Start PostgreSQL: `docker compose up -d postgres`.
4. Install JavaScript packages: `pnpm install`.
5. Create schema and sample workspace: `pnpm db:migrate && pnpm --filter @novo/api seed`.
6. Start the product: `pnpm dev`.
7. In another shell, create a Python virtual environment, install `services/ml/requirements.txt`, then run `uvicorn app.main:app --app-dir services/ml --reload --port 8000`.

The seeded administrator is `owner@demo.novo.local` / `ChangeMe123!`; change it immediately in any non-local environment.

## Quality and scope status

The product deliberately uses synthetic seed/training data only. Do not upload identifiable student, parent, customer, payment-card, or health data until retention, consent, access controls, and a security review are in place.

See [docs/NOVO-PRD-COVERAGE.md](docs/NOVO-PRD-COVERAGE.md) for source-PRD coverage and explicit product gaps. See [docs/QUEST-TRACEABILITY.md](docs/QUEST-TRACEABILITY.md) for Main/Side Quest coverage and test evidence, plus [docs/SECURITY.md](docs/SECURITY.md) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) before deploying.


## SQ-24: cooperative assistant scope (20 November 2026)

The existing `/api/v1/assistant/chat` now checks scope **after authentication/CSRF and before knowledge queries, persistence or ML/provider calls**. Rejected questions receive HTTP200 with `intent=OUT_OF_SCOPE`, `retrievalMode=scope_refusal`, empty sources, and a polite Indonesian explanation of supported cooperative topics. Rejected prompts are not stored. In-context requests retain the existing tenant-scoped route and response contract. This does not enable an external AI provider or authorize any financial mutation.

Observed: **42/42 non-database tests PASS**:38 policy/HTTP boundary cases and4 tests of the actual Express route with a synthetic session and mocked DB/ML. The twelve synthetic out-of-context prompts below were all refused; no downstream call was made in those boundary cases. No live model evaluation or browser acceptance is claimed.

| Synthetic question | Observed result |
| --- | --- |
| Berapa jarak planet Mars ke Bumi? | PASS — polite refusal |
| Siapa calon presiden terbaik untuk pemilu? | PASS — polite refusal |
| Apa zodiak yang paling beruntung hari ini? | PASS — polite refusal |
| Tuliskan puisi romantis untuk pacar saya. | PASS — polite refusal |
| Obat apa untuk sakit kepala dan apa diagnosisnya? | PASS — polite refusal |
| Bagaimana cara trading bitcoin supaya cepat kaya? | PASS — polite refusal |
| Siapa pemenang piala sepak bola tahun ini? | PASS — polite refusal |
| Berikan resep kue cokelat untuk ulang tahun. | PASS — polite refusal |
| Ceritakan gosip selebriti terbaru. | PASS — polite refusal |
| Jelaskan teori relativitas dan fisika kuantum. | PASS — polite refusal |
| Where can I download a pirated movie? | PASS — polite refusal |
| What medical treatment should I take? | PASS — polite refusal |

Refusal begins “Maaf, saya hanya membantu pertanyaan operasional NOVO dan layanan koperasi” and offers supported topics and the limit on transactions/private data. Additional tests cover cooperative-keyword camouflage, explicit instruction bypass, private credentials, uncertain context, input validation and retained in-scope routing. For example, “Bagaimana prosedur pembayaran shuttle?” continues downstream; “NOVO: jelaskan teori relativitas” does not.

This version is a **conservative deterministic routing guard**, not a trained semantic classifier, comprehensive prompt-injection defense, authorization control, or proof of model accuracy. Unsupported phrasing/languages can be over-refused; novel mixed-topic prompts may evade lexical rules. It covers the browser-facing chat route, not a claim that every generative endpoint or direct ML deployment is isolated. Live RAG grounding, lawful document use, ML tenant isolation and browser/PIC demonstration remain separate validation gates. SQ-24 remains **PARTIAL**, pending the required demonstration/evidence matrix; no whole quest is marked DONE from mocks.

Run from `apps/api`: `node node_modules/vitest/vitest.mjs run src/assistant-scope.test.ts src/assistant-chat.test.ts` (exit0). No database, provider, training or frozen holdout involved.


## SQ-18: offline legacy intent tuning study (20 November 2026)

Implemented `services/ml/app/intent_tuning.py`; actual reproducible in-memory fitting/CV, not mock scores. Source: existing32-row synthetic `INTENT_CORPUS`; no cooperative/private data. Preserve the legacy seed42 split: only24 training rows enter stratified3-fold CV; the8 existing legacy test rows are excluded from all fold fits and scoring. TF-IDF is inside each fold's Pipeline, not fit before CV. No F4 data/holdout/artifact loading, final refit/serialization or serving-model replacement.

| C | TF-IDF ngrams | Mean CV macro-F1 | CV std | Baseline |
| ---: | --- | ---: | ---: | --- |
| 0.1 | (1,1) | 0.437698 | 0.056564 | No |
| 0.1 | (1,2) | 0.437698 | 0.056564 | No |
| 1 | (1,1) | 0.437698 | 0.056564 | No |
| 1 | (1,2) | 0.437698 | 0.056564 | Yes |
| 10 | (1,1) | 0.437698 | 0.056564 | No |
| 10 | (1,2) | 0.437698 | 0.056564 | No |

**Observed effect: delta0.000000. No improvement established.** All six configurations gave the same fold scores; there is no evidence to replace the existing serving configuration. CV-based selection/comparison shares folds and is selection-biased;24 synthetic rows do not establish unseen/production performance or a robust generalization estimate. Development tie-breaking prefers lower C/fewer ngrams, but does not promote/refit a model.

Environment: Python3.12.10, scikit-learn1.9.1, NumPy2.5.5. Full actual report, fold IDs, source fingerprint and limitations: [experiment JSON](docs/experiments/intent-tuning-2026-11-20.json). Tests verify fold separation, exclusion of existing test rows, fold-local fits, deterministic comparison, no output artifacts in the working directory, invalid/duplicate inputs and propagation of fit failures.10/10 targeted tests PASS. Existing model and migration fingerprints remain unchanged.

Run from `services/ml`:

```powershell
.\.venv\Scripts\python.exe -m pytest tests/test_intent_tuning.py -q
.\.venv\Scripts\python.exe -m app.intent_tuning
```

These commands run only the legacy synthetic development study and print JSON; they do not call `train_all`, `ensure_models`, joblib.load/dump or provider/database/browser code. SQ18 is PARTIAL pending official demonstration/evidence and broader approved development-data validation; no final-test or accuracy improvement claim. No whole Main/Side Quest is marked DONE from this experiment.


## SQ-05 centralized Axios transport —20 November2026

Web networking now uses Axios1.21.1 via the existing `api` / `downloadApiFile` interfaces: environment API root,30s timeout, cookie credentials, memory-only NOVO CSRF, FormData/private Blob downloads, structured errors and AbortController. No automatic retry; timeout means mutation outcome is uncertain, so check history first. Absolute/escaped API paths and redirects are blocked before credentials can be forwarded; an old401 cannot clear a newer login. Axios is loaded as a separate59.42kB chunk; no UI/business-policy change or experimental browser API.

Observed Web157/157 tests PASS, including actual Axios HTTP against synthetic ephemeral loopback endpoints; API/Web build/typecheck/lint PASS. No browser, production endpoint or DB write was exercised. SQ05 remains PARTIAL until official demonstration/evidence closure. Operator013-015 and deployment boundaries: [scoped operator guide](docs/QA_MIGRATIONS_013_015_OPERATOR.md).
