# API contract

Base path: `/api/v1`. Browser requests authenticate **only** with the `novo_session` HttpOnly cookie. The server stores only the SHA-256 session hash, resolves the active user and role on every protected request, and derives tenant scope from that record. Browser clients must never send `Authorization: Bearer` credentials.

Errors share this shape:

```json
{"error":{"code":"VALIDATION_ERROR","message":"Check the submitted fields.","details":{}}}
```

## Operational activity (07A)

New activity actions use explicit role permissions and session-derived tenant scope. All writes use the existing browser session, trusted Origin and CSRF middleware. The synthetic demo uses tenant-wide unit visibility for authorized activity roles. A selected unit is a classifier field and does not confer access to a unit.

| Endpoint | Contract |
| --- | --- |
| `POST /activities` | Strict JSON `{ unitCode, noteDeidentified, category, occurredAt }`. Returns 201 with the activity and revision 1. Create and metadata audit are atomic. |
| `GET /activities` | Optional `unitCode`, `category`, `from`, `to`, `cursor`, `limit`. Returns `{ data, nextCursor }` ordered by occurredAt and ID descending. Limit defaults to 25 and is capped at 100. |
| `GET /activities/:id` | Returns the current record or 404 if unavailable within the caller's tenant. |
| `PATCH /activities/:id/category` | Strict JSON `{ category, expectedRevision }`. Update and metadata audit are atomic. Stale revisions return 409 `ACTIVITY_REVISION_CONFLICT`. An unchanged category at the current revision returns the existing record. |
| `GET /activities/aggregate` | Requires `from` and `to`, optional `unitCode`. Counts final categories and daily volume from one snapshot within `[from,to)`, at most 366 days, with Asia/Jakarta daily buckets. Response contains total, category counts, day counts and applied filter metadata. |
| `GET /activities/:id/audit` | Returns up to 100 activity events with actor ID, action, timestamp and category/unit/revision metadata. Activity events are excluded from the generic audit endpoint. |

Dates require ISO timestamps with timezone. Only the existing F4 category labels are used. The activity save operation does not call F4. The UI may request an optional suggestion through the existing local proxy before an authorized user confirms the category.

## Browser session and CSRF contract

| Endpoint / method | Browser requirements | Response contract |
| --- | --- | --- |
| `POST /auth/bootstrap` | JSON body and `Origin` equal to `WEB_ORIGIN` (or matching Referer fallback). | Sets `novo_session` HttpOnly cookie; returns `{user, tenant, csrfToken}` and never a session token. Only works before the first tenant exists. |
| `POST /auth/login` | JSON credentials and trusted Origin/Referer. | Sets a new opaque HttpOnly cookie; returns `{user, tenant, csrfToken}` and never a bearer token. |
| `GET /me` | Cookie only; no CSRF header. | Returns `{user, tenant, csrfToken}` with a stable session-bound CSRF value. Concurrent reads return usable equivalent values; legacy sessions are upgraded atomically. |
| `POST /auth/logout` | Trusted Origin/Referer and `X-Novo-Csrf` when the session is active. | Revokes the active server-side session, clears the cookie, and returns `204`. A missing/previously revoked cookie also returns `204`. |
| Every other `POST`, `PUT`, `PATCH`, `DELETE` | Cookie, `X-Novo-Csrf`, and trusted Origin/Referer. | Rejects missing/invalid CSRF as `403 CSRF_INVALID`; rejects an untrusted origin as `403 UNTRUSTED_ORIGIN`. |

`GET`, `HEAD`, and `OPTIONS` do not require a CSRF header. The React client uses `credentials: "include"`, stores the CSRF token only in memory, deliberately leaves multipart `FormData` content types to the browser, scopes cached protected data to tenant/user/role, and removes that cache on account change or unauthentication. Logout only clears local state after server confirmation (`204`) or an already-invalidated `401`; other failures remain visible and retryable.

Role-gated UI must mirror server delegation rather than inventing a second authorization policy. In particular, `SUPER_ADMIN` delegates to all defined roles in `requireRoles`; the server remains the authorization boundary and every lookup still derives the tenant from the active session.

| Area | Endpoint | Purpose |
| --- | --- | --- |
| Master data | `GET/POST/PATCH /master-data`, `PATCH /master-data/:id/active`, `GET/POST /members`, `GET/POST /products` | School identity directory, cooperative-member linkage, and product catalog |
| Store | `GET/POST /sales`, `POST /sales/:id/void`, `POST /products/:id/receipts`, `POST /products/:id/adjustments`, `GET /products/:id/movements` | POS transactions, sale voids, stock receipts and adjustments, and auditable inventory history |
| Shuttle | `GET/POST /shuttle/routes`, `GET/POST /shuttle/subscriptions`, billing-period, settlement, and report endpoints | Tenant-scoped route, subscription, billing, settlement, and reporting flow. The retired direct-invoice route fails closed. |
| Billing | `GET /billing/invoices`, `POST /billing/invoices/:id/payments`, `POST /billing/payments/:id/verify`, `POST /billing/payments/:id/reverse` | Invoice collection, verification, reversal, and overpayment guard |
| Catering | `GET/POST /catering/orders`, `PATCH /catering/orders/:id/status` | Catering order flow |
| Funding | `GET/POST /funding/accounts`, `POST /funding/accounts/:id/entries` | Savings accounts and immutable ledger entries |
| Financing | `GET/POST /financing/applications` | Application and receivable schedule creation |
| Purchasing | `GET/POST /purchasing/requests` | Explicit procurement extension |
| AI/Data | `GET /dashboard`, `POST /analytics/demand-forecast`, `GET/POST /knowledge-documents`, `POST /ai/assist`, `POST /assistant/chat` | Dashboard data, protected ML demand forecast, RAG context, provider-backed GenAI, ML-service RAG |
| Governance | `POST /attachments`, `GET /attachments/:id/download`, `GET /audit-logs` | Signature-checked attachment upload, tenant-scoped download, and audit review |
## Store inventory idempotency contract

Both inventory mutation endpoints use the `/api/v1` base path:

| Endpoint | Operation | Required browser headers |
| --- | --- | --- |
| `POST /products/:id/receipts` | Receive stock and record a `STOCK_RECEIPT` movement | `Idempotency-Key`, `X-Novo-Csrf`, trusted `Origin`/`Referer`, and session cookie |
| `POST /products/:id/adjustments` | Adjust stock and record a `STOCK_ADJUSTMENT` movement | `Idempotency-Key`, `X-Novo-Csrf`, trusted `Origin`/`Referer`, and session cookie |

The `Idempotency-Key` value is a trimmed ASCII string of 8-128 characters matching `[A-Za-z0-9][A-Za-z0-9._:-]{7,127}`. A missing or malformed key returns HTTP `400`.

The key is scoped to the authenticated tenant, not to an individual product or endpoint. Tenant identity is resolved from the current session. The same key can be used independently by different tenants.

Clients must generate a new key for each distinct inventory mutation and retain that key when retrying the *same* mutation. The operation, product ID, and normalized request fields contribute to a SHA-256 fingerprint. Receipt fingerprints include quantity, optional reference, and the unit-cost action/value; adjustment fingerprints include quantity, optional reference, and reason. Omitting a receipt unit-cost change is distinct from explicitly clearing its value.

| Result | HTTP status | Behaviour |
| --- | --- | --- |
| First successful mutation | `201` | Updates stock and creates one movement and audit record |
| Repeat with the same tenant, key, operation, and fingerprint | `200` | Returns the existing movement without applying stock changes or writing duplicate movement/audit records |
| Reuse of a key for different input or a different inventory operation | `409 IDEMPOTENCY_KEY_REUSED` | Rejects the conflicting mutation without changing inventory |
| Missing or invalid key | `400` | Rejects the request before performing an inventory mutation |

Inventory writes use serializable database transactions. If an attempted mutation fails and its transaction rolls back, the key is not committed and the original request can be retried.

`GET /products/:id/movements` returns tenant-scoped stock history and requires authentication, but no idempotency header. Internal `idempotencyKey` and `inputFingerprint` fields are excluded from public movement responses, including successful mutations and replays.

## Shuttle foundation contract

`GET /shuttle/routes` accepts optional `q`, `active`, `page`, and `pageSize` query parameters and returns `{ data, pagination }`. Search covers route code/name. `GET /shuttle/subscriptions` accepts optional `q`, `routeId`, `status`, `page`, and `pageSize`, returns the same envelope, and searches the current tenant's member and route fields only.

`POST /shuttle/subscriptions` rejects an `endDate` before `startDate`, a foreign or inactive route, and an ineligible current cooperative member. `GET` and `POST` use the same explicit response contract: IDs, lifecycle dates, minimal rider identifier/name, route fields required by the Shuttle UI, and safe whole-Rupiah rates. They deliberately exclude tenant IDs, payer contact details, full student records, and invoice/payment history. The permitted Shuttle subscriber identity policy remains an open business decision recorded in `SPRINT05_BUSINESS_DECISIONS.md`; this endpoint preserves the existing cooperative-member model until a reviewed migration changes it.

`POST /shuttle/subscriptions/:id/cancel` is an operations-role correction endpoint. It requires a 5–500 character reason, derives the tenant from the session, changes only an active same-tenant subscription to `CANCELLED`, and writes one `cancel` AuditLog in the same serializable transaction. A repeated cancellation is a no-op `200` response and does not write another audit entry. Existing invoices are retained as history; new ad-hoc invoices and billing-period generation reject cancelled subscriptions.

Existing Shuttle Route, Subscription, Invoice, and Payment writes now include their AuditLog record in the same serializable transaction. Payment recording retries PostgreSQL serialization conflicts and rejects an overpayment without committing either the payment or its audit record. `POST /shuttle/subscriptions/:id/invoices` is retired and fails closed with `409 LEGACY_SHUTTLE_INVOICE_ENDPOINT_RETIRED`; a valid Shuttle invoice is created only through billing-period generation and finalization, so it has the required period and immutable snapshots. This is a data-integrity guarantee, not an approval of billing-period, proration, share, settlement, or refund policy.

A checkout idempotency key belongs to the separate `POST /sales` contract. A sale void is not a payment refund.

## Shuttle billing and payment contract

`POST/GET /shuttle/billing-periods` creates or lists a tenant-scoped monthly period. `POST /shuttle/billing-periods/:id/generate` creates missing invoice drafts idempotently, while `POST /shuttle/billing-periods/:id/finalize` publishes draft invoices and finalizes the period. The server derives calendar-day count from the stored `Asia/Jakarta` bounds; it never derives a month from a UTC-shifted local-midnight timestamp. A proration below one Rupiah is rejected with `409 PRORATED_AMOUNT_BELOW_ONE_RUPIAH` instead of attempting an invalid zero-value financial snapshot. The browser must treat `409 BILLING_PERIOD_FINALIZED` as a refresh-required state, not a successful submission.

**Provisional Shuttle money boundary:** route rate, ad-hoc Shuttle invoice amount, and Shuttle payment amount must be positive whole Rupiah within the documented API range. Fractional Rupiah, non-finite values, zero/negative payment amounts, and out-of-range values are rejected with `400 VALIDATION_ERROR`; they are never rounded or truncated. Server-side payment balance, invoice status, settlement split, and Shuttle-report aggregation use exact integer arithmetic before returning ordinary JSON numbers for valid in-range values. This is a Capstone technical policy pending finance/PIC confirmation for operational data.

`GET /billing/invoices` remains a finance-role-only generic read. Its response deliberately exposes only invoice/payment financial fields plus the minimal Shuttle route and rider display identifiers needed by the current UI; it excludes tenant identifiers, payer contact, full identity records, and unrelated relation fields. The client derives an informational outstanding amount from **VERIFIED** payments only; the server remains authoritative for payment acceptance, invoice status, and overpayment decisions.

The Shuttle state-machine writes `POST /billing/invoices/:id/payments`, `POST /billing/invoices/:id/void`, `POST /billing/payments/:id/verify`, and `POST /billing/payments/:id/reverse` accept only same-tenant invoices with a Shuttle billing period and Payment records with a non-null Shuttle status. Generic Invoice/Payment records remain reusable but are rejected from these Shuttle routes with `404 NOT_FOUND`, without mutation or audit. New payment/verification writes are rejected once the related Shuttle period has a settlement. An identical eligible same-tenant payment reference (invoice, whole-Rupiah amount, and method) is an idempotent replay; a mismatched, generic, or reversed reference returns `409 PAYMENT_REFERENCE_REUSED`. `POST /billing/payments/:id/verify` and `POST /billing/payments/:id/reverse` are finance-role actions. A reversal after allocation returns `409 PAYMENT_ALLOCATED_TO_SETTLEMENT` without changing the payment.

**Provisional Cashier collection contract:** `GET /shuttle/billing/collectible-invoices` is a tenant-scoped, read-only selection endpoint for payment-recording roles. It selects only finalized-lifecycle Shuttle invoices (an invoice with a `shuttleBillingPeriodId`), accepts bounded `q`, `page`, and `pageSize` parameters, and returns only invoice ID/reference, minimal rider/route/billing-period context, whole-Rupiah invoice amount, currently collectible amount, status, and due date. It does not return Payment history, settlement metadata, vendor/cooperative shares, or finance-management fields. A collectible invoice is `ISSUED`, not `VOID`, and has a positive balance after both `RECORDED` and `VERIFIED` payments. This least-privilege Cashier access remains subject to PIC/business approval.

`POST /billing/invoices/:id/void` is a finance-role correction endpoint. It requires a reason and is tenant-scoped, serializable, and audit-backed. It returns `409 INVOICE_HAS_PAYMENTS` for any invoice with a Payment and `409 INVOICE_SETTLED` when a related Payment is allocated to ShuttleSettlement. A repeated void is a no-op `200` response with no additional audit record. `GET /shuttle/report` excludes `VOID` invoices and their payments from billed, paid, and outstanding amounts.

`PUT/GET /shuttle/financial-config`, `POST /shuttle/billing-periods/:id/settlements`, `GET /shuttle/settlements`, `POST /shuttle/settlements/:id/approve`, and `POST /shuttle/settlements/:id/mark-paid` are finance-controlled. Share amounts are calculated and snapshotted by the server; a browser never submits calculated vendor/cooperative amounts. Repeating settlement generation returns the existing tenant/period settlement with `200` and `idempotentReplay: true`; a concurrent unique-key winner is resolved the same way. Settlement responses consistently expose `verifiedAmount`, `vendorAmount`, and `cooperativeAmount` as safe, whole-Rupiah JSON numbers; database `Decimal` values are never used for browser-side arithmetic. Repeating a payment with the same tenant reference and identical invoice/method/amount also returns `200` with `idempotentReplay: true`; a mismatched reuse returns `409 PAYMENT_REFERENCE_REUSED`.

Payment proof uses `POST /attachments` with multipart fields `entityType=Payment`, `entityId`, and `file`; only PDF/JPEG/PNG/WEBP with matching content signature, MIME type, and extension up to 5 MiB are accepted. The response deliberately excludes `storageKey`, hash, filesystem path, and public URL. A proof download is only available through authenticated `GET /attachments/:id/download`; no endpoint currently lists historical Payment attachments, so the current UI only displays a proof uploaded in its active session.

There is currently no API to edit a Shuttle route, change a subscription lifecycle state, model a Guardian relation, retrieve one invoice by ID, or list Payment attachments. The web client must not imitate these capabilities locally.

## Store SKU contract

`POST /products` and `PATCH /products/:id` accept only 2–50 character ASCII SKU values matching `[A-Za-z0-9][A-Za-z0-9._/-]{1,49}` and return/store their uppercase canonical form. The tenant-scoped Product uniqueness boundary is also enforced by PostgreSQL; clients must not depend on preservation of SKU letter case.

## CP6 activity-category suggestion contract

The private FastAPI service exposes `POST /v1/activity-category/predict` for F4. It accepts only `{ "note_deidentified": string }` after de-identification and returns an enum `predicted_category` (`INVENTORY`, `SALES`, `SERVICE`, or `ADMINISTRATION`), either `confidence` **or** `decision_score`, `model_version`, `label_version`, and `inference_status: "ok"`. A decision score is not a probability. FastAPI loads only `NOVO_ACTIVITY_MODEL_DIR` (default `./models/activity_category_v02_final`) and its configured `NOVO_ACTIVITY_MODEL_VERSION` (default `activity-category-v0.2-39098d6f4f26`); it rejects an absent, mismatched, or non-final artifact without retraining or falling back to an earlier artifact. `NOVO_ML_SERVING_MODE=activity_only` is the no-retraining F4 mode: it skips legacy intent/demand loading and reports those capabilities unavailable rather than synthesizing a fallback.

Browsers must call `POST /api/v1/analytics/activity-classification`, never FastAPI directly. The cookie-authenticated Express route requires the existing CSRF and trusted-Origin controls plus `OWNER`, `ADMIN`, or `ANALYST` server permission (including the documented delegated roles). It accepts the strict request `{ "noteDeidentified": string }` with 3–500 meaningful characters; `tenantId` and unknown fields are rejected. Tenant scope is derived only from the server session.

The public response is `{ predictedCategory, modelVersion, labelVersion, inferenceStatus: "SUCCESS", confidence? | decisionScore? }`. `503 ML_SERVICE_UNAVAILABLE`, `504 ML_SERVICE_TIMEOUT`, and `502 ML_SERVICE_INVALID_RESPONSE` are fail-closed outcomes: clients must offer a manual draft choice rather than fabricate a prediction. The audit record includes only the selected label/version/status, never the raw note. This checkpoint neither persists an activity nor changes an invoice, settlement, stock movement, or any other business record; accepting/correcting a category remains browser-only draft state.

The model was final-evaluated once on a small synthetic hold-out. Its score does not establish operational accuracy or production readiness. Dataset privacy, grouped split, final-evaluation gate, and reproducibility requirements are in `docs/ACTIVITY_DATASET_CONTRACT.md`.

## Model-service contract

The backend calls the private FastAPI service, not the browser.

| Endpoint | Request | Response |
| --- | --- | --- |
| `POST /v1/intent/predict` | `{text}` | `{intent, confidence, model}` |
| `POST /v1/demand/predict` | `{day_of_week, month, active_subscriptions, promotion}` | `{predicted_daily_demand, model, caveat}` |
| `POST /v1/rag/answer` | `{question, documents:[{id,title,content}]}` | `{answer, sources, intent, retrievalMode}` |
| `GET /v1/evaluations` | none | Hold-out comparisons for both trained model families |

The ML service returns `503` while models load and reports a retrieval-only fallback when configured generation is unavailable. Treat these as normal, visible availability states rather than silent success.

# F5 activity insights — 19 November 2026

`POST /api/v1/analytics/activity-insights` requires the existing session/CSRF/trusted-origin middleware and the **exact** activity aggregate permission allowlist. Body is strict `{from: ISO timestamp with offset, to: ISO timestamp with offset, unitCode?: STORE|SHUTTLE|CATERING|FUNDING|FINANCING}`; `[from,to)` must be ordered and at most93days. Tenant/user/prompt fields are rejected. Server computes category/day counts in one parameterized tenant-bound query; no notes/names/financial rows are sent to generation.

Success201: `{id,createdAt,insight:{version:1,mode:GENERATIVE|AGGREGATE_ONLY,reason,model,aggregate,narrative:{headline,facts:[{category,count}],recommendations}}}`. Source aggregate has the existing ActivityAggregate contract/timezoneAsia/Jakarta. Provider facts are unique known categories with counts matching source; prose quantities rejected. Qualitative advice is assistance, not validated financial/causal analysis. Generation defaults disabled; only separately approved `ACTIVITY_INSIGHTS_PROVIDER_ENABLED=true` plus server key enables a bounded proprietary request. Disabled/unconfigured/empty/timeout/quota/schema/grounding failure yields labelled aggregate-only fallback, not false GenAI success. Database/audit failure is an error, not fallback success. AiInteraction and AuditLog are written atomically using existing tables, no migration.

`GET /api/v1/analytics/activity-insights` (no query params) returns `{data:[{id,createdAt,insight}]}` for the current user's last10 same-tenant snapshots of featureACTIVITY_INSIGHTS_V1. Invalid stored content yields insight:null; raw prompt/provider response never returned. No edit/delete endpoint for historical summaries. Test evidence is mocked DB/provider; real QA persistence and proprietary network inference pending authorization.

# Catering FR-009 vendor fees — 20 November 2026

Base `/api/v1/catering`; existing session, trusted-origin and CSRF middleware apply. Tenant and actor derive exclusively from the session. Bodies/queries are strict. Shared DTO/permission contract: `packages/contracts/src/catering.ts`. Legacy `/orders` remains unchanged.

| Endpoint | Contract / permission |
|---|---|
| GET /vendors, /packages, /periods | read; page/pageSize/q, packages also vendorId; `{data,total,page,pageSize}`. Period includes package/vendor and invoice/payment history. |
| POST /vendors | manage; `{code,name}`; 201. PATCH `/vendors/:id/active` takes `{active}`. |
| POST /packages | finance; `{vendorId,name,kind:LUNCH\|SNACK,servicePrice,feeBps}`; 201. Price is positive whole Rupiah, basis points 0–10000. PATCH `/packages/:id/active` takes `{active}`. Pricing is immutable. |
| POST /periods | manage; `{packageId,title,startsAt,endsAt}` ordered ISO timestamps with offsets; 201 with price/share snapshot. Exact duplicate package/date window rejected409. |
| GET /identities | manage; page/pageSize/q; active same-tenant MasterData identities, minimal identifying fields. Membership is not required. |
| GET /periods/:id/participants | read; page/pageSize; own-period roster. |
| POST /periods/:id/participants | manage; `{identityId,active?:boolean}`; own active identity for enrollment/reactivation; frozen after invoice. |
| POST /periods/:id/invoice | finance; `{}`; 201, existing own-period invoice replay200. Snapshot active roster; no empty/inactive identities. |
| POST /invoices/:id/payments | finance; `{amount,method:CASH\|TRANSFER\|QRIS,reference}`; 201 / identical reference replay200, conflicting reuse or overpayment409. Reference 6–80 ASCII letters/digits/underscore/hyphen, unique within tenant. |
| GET /report | read; optional periodId; `{invoiceCount,serviceValue,feeBilled,feeReceived,feeOutstanding}` from tenant-bound SQL, not fixture data. |

Read: OWNER/ADMIN/SUPER_ADMIN/CHAIRMAN/TREASURER/CATERING_MANAGER/ADMIN_STAFF/BUSINESS_DEVELOPMENT/FINANCE_OFFICER/AUDITOR. Manage: OWNER/ADMIN/SUPER_ADMIN/CATERING_MANAGER/ADMIN_STAFF/BUSINESS_DEVELOPMENT. Finance: OWNER/ADMIN/SUPER_ADMIN/TREASURER. No global role-delegation changes.

Fee = participants × period service price × feeBps/10000; exact whole Rupiah only. No implicit day multiplier or rounding; fractional fee422 pending policy. Gross consumer service value is NOT cooperative revenue. Zero fee closes without a fabricated receipt. Writes and audit use serializable transactions with bounded conflict retries; payment reference and one-invoice-per-period constraints support idempotency. Foreign resources404, disallowed role403, frozen/conflicting state409. Missing deployed schema503. Migration013 is **not applied**; real persistence, constraint/concurrency and tenant-isolation tests PENDING QA authorization/access. No cancellation/proration/refund policy invented.

# Funding FR-010 — 20 November 2026

Base `/api/v1/funding`, existing session/origin/CSRF enforced. Strict server-validated input; tenant/actor never accepted from JSON. DTO/permissions: packages/contracts/src/funding.ts. This replaces the earlier three Funding handlers, not a second ledger. New categoryId/kind/reference contract requires updated clients; obsolete direction-only/optional-reference writes are rejected rather than silently classified.

| Endpoint | Permission and contract |
|---|---|
| GET /categories | read; page/pageSize/q; `{data,total,page,pageSize}`. |
| POST /categories | configure; `{code,name,restricted,allowWithdrawal?:false,allowRefund?:false}`; flags optional booleans default false; restricted + general withdrawal forbidden400. 201. |
| PATCH /categories/:id | configure; `{active?,allowWithdrawal?,allowRefund?,reason}`; at least one flag, reason8–240. Audits old/new flags. No retroactive restricted/type change. |
| GET /members | post; page/pageSize/q, minimal active eligible same-tenant linked non-student members; no student membership. |
| GET /accounts | read; page/pageSize/q/categoryId; paged account/member/category plus exact all-history balance. |
| POST /accounts | post; `{memberId,categoryId}`; active eligible member and active same-tenant category; 201 or duplicate409. |
| PATCH /accounts/:id/category | configure; `{categoryId,reason}` only for historical NULL category. Audited one-time classification, preserves all entries; duplicates/reclassification409. |
| GET /accounts/:id/entries | read; page/pageSize/from/to; ISO offsets with half-open `[from,to)`; stable occurredAt/id order. `{data,total,page,pageSize,balance,account}`; balance always full ledger, not filtered balance. |
| POST /accounts/:id/entries | post; `{kind:DEPOSIT|WITHDRAWAL|REFUND,amount,description,reference}`. Positive whole Rupiah1..999999999999; description8–240; reference6–80 ASCII alphanumeric/underscore/hyphen, unique per account. 201, exact payload replay200, conflicting reference/insufficient funds/disabled policy409. CREDIT deposit; DEBIT withdrawal/refund. |
| POST /accounts/:id/entries/:entryId/reversal | configure; `{reference,reason}`; full opposite original amount/direction, same account, reason8–240. 201, identical reversal replay200, duplicate/chain/overdraft409. Original unchanged, no edit/delete. A bookkeeping correction, not event cancellation/refund authorization. |
| GET /report | read; no query; `{accountCount,credits,debits,balance,restrictedBalance,unclassifiedBalance}` SQL-derived. Funds remain liabilities/titipan, not revenue. |

Read: OWNER/ADMIN/SUPER_ADMIN/CHAIRMAN/TREASURER/FINANCE_OFFICER/AUDITOR. Post: OWNER/ADMIN/SUPER_ADMIN/TREASURER/FINANCE_OFFICER. Configure/classify/reverse: OWNER/ADMIN/SUPER_ADMIN/TREASURER. No global delegation change. Policy flags are explicit configuration, not evidence of PIC approval; new categories default deny and restricted categories cannot allow generic withdrawal. Current active non-student linked-identity eligibility is retained; new external identity support requires its own specification.

Amounts/balances serialize as exact decimal strings (historical cents preserved); all application arithmetic uses BigInt cents. New non-reversal postings require whole Rupiah. Account revision contention + Serializable retry and audited atomic writes; unique account/reference and reversal link. Concurrent unique conflicts409 require checking history/retrying the same reference. No arbitrary balance setter, ledger update/delete or fabricated seed. Foreign resources404, denied role403, invalid input400, missing deployed schema503. Migration014 candidate and append-only SQL guards are not executed; actual PostgreSQL persistence, concurrency and trigger verification remain PENDING after separately authorized migrations013/014.

# Financing FR-011 procurement - 20 November 2026

Base `/api/v1/financing`; authenticated tenant/actor, existing cookie/CSRF/trusted-origin middleware. Strict JSON schemas. DTO/permissions in packages/contracts/src/financing.ts. Replaces old generic cash-loan handlers; clients must adopt new procurement fields. Legacy stage=NULL records are readable but cannot be mutated through new workflow. No existing ledger, Funding, Catering or generic Shuttle invoice/payment contract changed.

| Endpoint | Contract |
|---|---|
| GET /members | request role; paged minimal active eligible same-tenant non-student cooperative members. |
| GET /applications | read; page/pageSize/q/stage; `{data,total,page,pageSize}` including request, procurement, actual terms, BAST, invoice and existing receivable projections. |
| GET /applications/:id | read; exact same-tenant detail404 if foreign. |
| POST /applications | request; `{memberId,reference,purpose,supplier,items:[{name,quantity,unitCost}]}`; 1..50 lines, qty1..100000, positive whole Rupiah costs. Server computes estimate, creates existing ProcurementRequest + FinancingApplication + audit atomically; no speculative receivable. 201 / exact-reference replay200. |
| POST /applications/:id/decision | approve; `{expectedRevision,decision:APPROVE|REJECT,reason}`; SUBMITTED only, no self approval. Request approval or terminal rejection/cancelled PR. |
| POST /applications/:id/procurement | procure; `{expectedRevision,items,sellingPrice,costReference,commercialBasis}`; REQUEST_APPROVED or pre-approval PROCURED only. Items/name/quantity must match original full scope; server derives HPP. Explicit total internal selling price; audit includes old/new costs. No implicit markup/deviation threshold. |
| POST /applications/:id/approve-terms | approve; `{expectedRevision,reason}`; PROCURED only, approver differs from requester/cost recorder; freezes actual HPP/price. |
| POST /applications/:id/bast | procure; `{expectedRevision,bastNo,receivedBy,deliveredAt,notes}`; TERMS_APPROVED only, full handover, non-future ISO timestamp with offset. Posted number/receiver/time immutable. Record/evidence reference, not proof of signed/uploaded BAST. |
| POST /applications/:id/invoice | finance; `{expectedRevision,invoiceNo,dueDate,agreementReference}`; DELIVERED only, agreed ISO due timestamp >= handover; one existing Receivable at approved selling price, no generated installment schedule. |
| GET /applications/:id/receipts | read; page/pageSize; append-only receipt/reversal history. |
| GET /applications/:id/history | read; page/pageSize; tenant/resource-verified workflow audit and minimal actor identity. |
| POST /applications/:id/receipts | finance; `{amount,method:CASH|TRANSFER|QRIS,reference,description}`; INVOICED/CLOSED, amount cannot exceed remaining; journal, paid projection, outstanding and audit atomically updated. 201 / exact replay200; conflicting reference/overpayment409. |
| POST /applications/:id/receipts/:receiptId/reversal | approve; `{reference,reason}`; full original receipt amount, same application/tenant, no reversal chain/double correction. Restores outstanding and opens CLOSED invoice; original immutable. Recording correction, not automatic cash refund. 201 / exact replay200. |
| GET /report | read; no query; SQL totals for new invoiced procurement: invoiceCount,actualHpp,sellingPrice,grossMargin,received,outstanding. Margin=approved selling price-actual HPP, net receipts subtract reversals. Legacy excluded. |

All action reasons/evidence references8..500 chars, ref fields6..80 ASCII letters/digits/underscore/hyphen. Financial input whole Rupiah1..999999999999, calculated with BigInt; monetary output exact decimal strings. Read OWNER/ADMIN/SUPER_ADMIN/TREASURER/CHAIRMAN/FINANCE_OFFICER/PROCUREMENT_OFFICER/AUDITOR; request OWNER/ADMIN/SUPER_ADMIN/FINANCE_OFFICER/PROCUREMENT_OFFICER; approve OWNER/ADMIN/SUPER_ADMIN/TREASURER; procure OWNER/ADMIN/SUPER_ADMIN/PROCUREMENT_OFFICER; finance OWNER/ADMIN/SUPER_ADMIN/TREASURER/FINANCE_OFFICER. No global role inheritance changes; permanent matrix/commercial policy needs PIC review.

Workflow mutations return200; stale expectedRevision409 and wrong state409 prevent duplicate actions. Serializable transactions retry bounded P2034 conflicts; reference uniqueness races may409 requiring history check/retry with the same reference. No ledger/price/BAST/invoice hard-delete or final edit API. Invalid input400, forbidden403, foreign404, state/reconciliation409, aggregate limits422, absent deployed schema503. Partial delivery/scope changes or old-record conversion blocked pending explicit policy. Migration015 and SQL immutable receipt/snapshot guards remain UNAPPLIED and unverified on PostgreSQL;013/014 also pending. Source/mocks do not establish persistence, trigger or lock correctness.

# Reporting Core FR-013 - 20 November 2026

`GET /api/v1/reports/:unit`, unit exactly STORE|SHUTTLE|CATERING|FUNDING|FINANCING|ACTIVITY. Existing session middleware; source tenant comes from authenticated context, never query parameters. Strict query `{from:YYYY-MM-DD,to:YYYY-MM-DD,page?:1,pageSize?:25}`, max366days/page10000/pageSize100. Local WIB midnight `[from,to)` maps to explicit UTC instants. No write endpoint, export, AI call or new migration.

Success200 is CoreReport (packages/contracts/src/reporting.ts): `{unit,from,to,timezone:Asia/Jakarta,generatedAt,consistency:READ_ONLY_REPEATABLE_READ,reconciliation:NO_FLAGS|REVIEW,metrics,rows,total,page,pageSize,notes}`. Each metric has `{key,label,kind:MONEY|COUNT|QUANTITY,value:string|null,basis}`. Money is signed exact decimal text, counts/quantities integer text; unavailable HPP/history remains null. Each minimal row has `{id,reference,occurredAt,event,amount,cost,quantity,method,detail}`; no activity free-text note/creator. Page order occurredAt DESC, event ID DESC; period summary independent of page. Snapshot consistency applies to one HTTP request, not a frozen report across pagination.

Read-only RepeatableRead transaction contains SET TRANSACTION READ ONLY and aggregate/count/page SELECTs. Parameterized CTEs scope every source to tenant before aggregating. Financial arithmetic cross-checks use BigInt cents. Mismatch409 REPORT_RECONCILIATION_REQUIRED; invalid400, forbidden403, unknown/missing schema503 REPORT_NOT_READY, absent summary/metric503 REPORT_INCOMPLETE; unrelated SQL failures remain errors, never a successful zero dataset. Empty valid data is200. NO_FLAGS means only no defined anomaly was detected, not independent accounting or PostgreSQL test certification.

| Unit | Source / metric meaning |
|---|---|
| STORE | Sale + historical cost snapshot; signed SALE/VOID events, StorePayment tender/reversal, StockMovement quantity journal. Never uses Product's current unitCost as old HPP. Unknown void time or cost flagged. Tender reversal is book adjustment, not proof of cash refund. |
| SHUTTLE | Finalized invoices and audit-timestamped invoice voids; only verified payment flows at verifiedAt, negative reversals at reversedAt. As-of unverified selection uses date boundaries even when later verified/reversed. APPROVED/PAID allocation distinct from paid vendor transfer. Drafts/generic payments excluded. Missing timestamps flagged and uncertain balances null. |
| CATERING | Invoice fee/participant snapshots plus per-invoice receipts; no invoice multiplication from joins. Consumer gross service value explicitly not cooperative revenue. Initial fee balance + period fee - receipts = ending balance. |
| FUNDING | All posted directions/legacy cents/reversals; opening + net credit/debit = closing. Restricted/unclassified use current category classification (historical assignment reconstruction not claimed). Deposits are liabilities/titipan, never revenue. |
| FINANCING | New procurement requests separate from posted invoice selling price/actual HPP; margin price-HPP. Receipt/reversal ledger and ending receivable. Legacy applications excluded explicitly, estimates not income. |
| ACTIVITY | Current corrected category/unit counts and minimal event references. Existing /activities/aggregate remains available; no note text or user identity exposed. |

Report rows combine event types. Do not sum all row amounts as revenue: e.g. an invoice and its payment are different events, not two sales. Metrics distinguish period flows from position before cutoff, and carry earlier balances. Each unit includes source definitions/warnings. No cross-domain revenue grand total.

Exact role sets in shared reportRoles: Store uses existing HPP roles; Shuttle existing finance roles without new Auditor/Chairman access; Catering/Funding/Financing existing explicit read roles; activity existing aggregate roles. No reliance on global delegation to expose financial information. UI at `/reports` presents only allowed choices; API enforces independently. Native date filters, principal-scoped cache, labelled keyboard-scroll semantic table and visible error/loading/reconciliation states; no dummy numbers before request. PostgreSQL execution/performance and actual authenticated browser journey remain PENDING; migrations013-015 still unapplied.

# Attachments FR-008 - 20 November 2026

Existing base `/api/v1/attachments`, same Attachment/AuditLog metadata and UPLOAD_DIR mounted private local storage. No new table or migration. Authenticated session/trusted-origin/CSRF apply to upload. Target/tenant/RBAC rechecked for all metadata/history/download and inside upload transaction. Supported entityType: Payment, Invoice, MasterDataRecord, ProcurementRequest, FinancingCost, FinancingBAST. Unsupported legacy types remain preserved but inaccessible until an explicit type policy exists.

| Endpoint | Contract |
|---|---|
| POST /attachments | Multipart `entityType,entityId,file`; additionally `sourceRevision` required for FinancingCost/FinancingBAST. One PDF/JPEG/PNG/WEBP1..5MiB, matching content envelope/MIME/extension; missing/generic browser MIME normalized from validated bytes. FinancingCost target is application ID after actual costs recorded; FinancingBAST target is application ID after BAST recorded. Strict fields; no client tenant/hash/path/actor accepted. 201 minimal AttachmentRecord. |
| GET /attachments | Required entityType/entityId, optional page1..10000/pageSize1..100(default25); `{data,total,page,pageSize}` ordered createdAt DESC/id DESC. Target must exist and be readable. |
| GET /attachments/:id | Own-tenant metadata and target authorization; AttachmentRecord includes id/entityType/entityId/filename/contentType/size/createdAt/status:RECORDED/binding. No storageKey/SHA/public URL. |
| GET /attachments/:id/history | Paged own-target audit id/action/time/minimal actor; raw storage/audit context not exposed. |
| GET /attachments/:id/download | Reauthorize target, verify real private-file bounds/type/size/hash and safe single file handle, then send bytes as attachment with nosniff/sandbox/private no-store. Missing storage503, integrity409; never public static/inline preview. |

RECORDED means metadata persisted, not signature/authenticity/current binary verification. Binding CURRENT/STALE/LEGACY_UNBOUND/NOT_APPLICABLE describes snapshot association only. Financing files bind server-derived cost/BAST fingerprint in existing upload audit. sourceRevision must match before/inside upload; changed target409 ATTACHMENT_TARGET_CHANGED before silently attaching to a newer snapshot. Metadata/audit transaction is atomic; local filesystem and DB are not one distributed transaction. Definite rollback removes only the newly created blob; cleanup failure503. Unknown commit outcome503 ATTACHMENT_COMMIT_UNCERTAIN preserves private bytes and instructs checking list before retry. No delete/replace/signature/approval endpoint is introduced.

Permissions are explicit in packages/contracts/src/attachments.ts: Payment Cashier/finance upload, plus Auditor read; MasterData administration only; Invoice finance upload/plus Auditor read; ProcurementRequest procurement upload/finance-procurement read; Financing cost/BAST upload matches existing procure roles, read matches existing Financing read roles. No global inheritance expansion or new legal-signing policy. Relation existence is checked, including Payment's invoice tenant; old nonexistent-target uploads are rejected.

File names are display-only and sanitized, storage key SHA256+random UUID; old SHA256+multer-random names supported if valid. Root/canonical path, inode/type/link count, metadata size and hash rechecked; verified Buffer sent to avoid a second unsafe path-open after validation. Frontend public/source/dist storage roots refused. Vite dev/preview blocks opaque private keys (also encoded /@fs paths) and keeps secret-file fs.deny defaults; deployment must keep mounted volume/ACL/reverse-proxy private. Envelope signatures are not a full decoder, antivirus, signed identity check or legal approval.

Financing changes: POST `/financing/applications/:id/approve-terms` additionally requires `costAttachmentId`; POST `.../invoice` additionally requires `bastAttachmentId`. Selected row must match tenant/application/type and current trusted upload fingerprint/hash; real binary checked inside existing financial transaction before stage/receivable writes. Missing/stale proof409, invalid ID400, unreadable storage503, integrity409. Financial audit records selected ID/SHA/fingerprint. No price/HPP/BAST/invoice value is changed by uploading supplemental evidence after finalization. Proof of signature, retention/delete/replacement approval policies remain PIC decisions, no such action enabled.

UI is integrated into Financing detail via reusable AttachmentPanel/ProofPicker: native file input, upload/error status, current-proof selection, metadata/history and authorized download through existing credentialed API client. Snapshot changes remount stale inputs; financial cache keys remain tenant/user/role scoped; failed uploads retain file selection. Browser Blob URLs are revoked. Existing Shuttle Payment multipart endpoint remains compatible, without Financing sourceRevision.

Observed non-DB tests/builds in FEATURE_DELIVERY.md. Actual Windows temp-file I/O/hardlink rejection passed; native symlink creation denied and SKIPPED, logical guards tested with mocks. Real PostgreSQL metadata + mounted-volume persistence, crash recovery/ACL and browser interaction remain PENDING; migrations013-015 unapplied. Do not infer these from mocks or historical acceptance runs.


## FR-014 system backup catalogue (source partial; default BLOCKED)

Base `/api/v1/admin/backups`; mounted behind existing session, CSRF and trusted-origin middleware. Exact SUPER_ADMIN plus server-configured operatorId AND controlTenantId required; this is not tenant export. Default runtime has no provider/operator. No client-controlled source/target URLs, storage paths or enable flags.

- `GET /capabilities`: administrator-only; operatorBound, backupEnabled, restoreEnabled=false, status, reason, retention. Default200/BLOCKED, no DB access.
- `GET /`: newest50 control-tenant jobs, statuses/timestamps/integrity/errorCode and safe receipt (encrypted size, attachmentCount, PostgreSQL major, schema-inventory SHA256, encrypted manifest SHA256). No object key, path, password, URL or binary.
- `GET /:uuid/history`: authorized job existence + tenant-scoped latest100 audit action/timestamp entries.
- `POST /`: strict `{reference,includeAttachments:true}`. Server provider required; default503. Unique reference/active-capture conflict409; completion201 only after complete integrity verification and atomic catalogue/audit write. Failure503 with safe error code, not raw provider output.
- `POST /:uuid/verify`: complete job + provider required; authenticated checksum/decrypt/all-component verification, audit; VALID200 or corrupt409/INVALID. Read/verify is audited, so this is POST with CSRF.
- `POST /:uuid/restore-preflight`: strict `{confirmReview:true}`; records blocked preflight,409/RESTORE_BLOCKED because no authorized real target exists. No database mutation beyond catalogue audit; no actual restore.
- No real restore/download/delete route. Unauthenticated401, role/operator403, unconfigured503, own missing job404. Global CSRF checks remain mandatory for all POSTs. Migration016/catalogue needs separately authorized QA validation before runtime enablement.


## SQ24 cooperative assistant scope

Existing `POST /api/v1/assistant/chat` request `{question:string}` and in-scope response contract retained. Existing session/trusted-origin/CSRF guards execute first. Invalid input stays400; missing session401; missing CSRF/untrusted origin403. Conservative deterministic scope guard runs before document queries, interaction writes and ML fetch. Rejected/uncertain/private-data/explicit-instruction-bypass questions return200 with `{answer,sources:[],intent:"OUT_OF_SCOPE",retrievalMode:"scope_refusal",scopeVersion:"cooperative-scope-v1"}`. No raw refused prompt is persisted or forwarded. Existing frontend consumes answer/intent/retrievalMode; no frontend change. This is application scope routing, not an authorization substitute or complete semantic security boundary. In-scope ML retrieval/generation and direct ML endpoints still require separate operational/privacy/tenant-isolation validation. No proprietary provider was called by this delivery.


## SQ05 Web HTTP client (server contracts unchanged)

`api<T>(path, RequestInit)` and `downloadApiFile(path)` now use centralized Axios fetch adapter, cookie credentials and memory-only x-novo-csrf on mutations. Existing ApiError status/code/message and204->undefined preserved.30s timeout maps to status0/REQUEST_TIMEOUT with unknown-mutation-outcome guidance; caller cancellation remains AbortError; network failure status0/NETWORK_ERROR, invalid success JSON502/INVALID_RESPONSE. No automatic retries. URL path/origin-prefix escapes and redirects refused; file uploads retain browser-generated multipart boundary, downloads remain credentialed Blob. Delayed401 from an older session does not invalidate a newer session. Axios dependency pinned1.21.1; no bearer/provider key or cookie-derived XSRF token added. UI cache/query scope and backend CSRF/RBAC/tenant enforcement unchanged.
