/**
 * REAL PostgreSQL persistence acceptance, NOT RUN during implementation.
 * No app/server/supertest, migrations, seed, container operations or AI provider.
 * Default discovery SKIPS this suite without importing Prisma or business modules.
 * A nonempty invalid opt-in fails collection before any database initialization.
 *
 * Phase B requires a SEPARATELY provisioned, empty, disposable PostgreSQL 17 cluster,
 * not the preview/old QA/rehearsal/default targets. Never reuse activity-qa.ts:
 * that helper is explicitly bound to forbidden port 15436.
 *
 * Required owner-controlled inputs (not read from .env):
 * NOVO_F5_PERSISTENCE_APPROVAL=APPROVED_NEW_DISPOSABLE_ONLY
 * NOVO_F5_PERSISTENCE_URL=<private PostgreSQL URL, never logged>
 * NOVO_F5_PERSISTENCE_RECEIPT=<absolute path to separately reviewed JSON>
 * NOVO_F5_PERSISTENCE_RECEIPT_SHA256=<owner-approved 64-hex digest>
 *
 * Receipt v1 contract, defined only for this test (NOT a business/API model):
 * { version:1, purpose:"NOVO_F5_PERSISTENCE_ONLY", runId:<32 lower hex>,
 *   approvalReference:<nonempty>, exclusiveWindowConfirmed:true,
 *   disposableConfirmed:true, approvedAtUtc:<ISO Z>, expiresAtUtc:<ISO Z>,
 *   host:"127.0.0.1", port:<approved new host port>,
 *   database:"novo_f5_persistence_qa_<12..32 lower hex>", role:<approved role>,
 *   schema:"public", systemIdentifier:<decimal string>, databaseOid:<decimal>,
 *   serverVersionNum:<17xxxx>, serverPort:<approved internal port>,
 *   postmasterStartedAtUtc:<ISO Z>,
 *   migrations:[{name:<001..012 directory>,checksum:<reviewed SHA256>}, ...] }
 * Window <=15 minutes. No automatic renewal or self-generated receipt/hash.
 * Database must already have comment:
 * NOVO_F5_PERSISTENCE_DISPOSABLE:<runId>
 * Receipt/hash are operator attestations, not cryptographic owner authentication.
 * Session checks are point-in-time; owner must maintain exclusive writer control.
 *
 * Only setup/test/cleanup hooks AFTER all gates can write synthetic fixture data.
 * Database identity/history are checked on the SAME transaction used for writes.
 * Cleanup expiry/identity/ownership failures FAIL the suite and retain residue for
 * separately authorized recovery. No global prefix cleanup or automatic retry.
 * A killed process cannot run afterAll: retain receipt/runId for manual recovery.
 * This tests trusted actor context, not login, cookies, CSRF or HTTP transport.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Request, Response, Router } from "express";
import type { AuthContext } from "./types.js";

const binding = vi.hoisted(() => ({ value: undefined as unknown }));
// Wire the production router to GUARDED REAL Prisma operations, not fake results.
// The ordinary db.ts/PrismaClient singleton and dotenv environment never evaluate.
vi.mock("./db.js", () => ({
  get prisma() {
    if (!binding.value) throw Error("F5_DATABASE_GATE_NOT_OPEN");
    return binding.value;
  },
}));
vi.mock("./env.js", () => ({
  env: {
    NODE_ENV: "test",
    ACTIVITY_INSIGHTS_PROVIDER_ENABLED: "false",
    OPENAI_API_KEY: undefined,
    OPENAI_MODEL: "synthetic-aggregate-only",
    WEB_ORIGIN: "http://localhost:5173",
  },
}));

const approval = process.env.NOVO_F5_PERSISTENCE_APPROVAL;
if (approval && approval !== "APPROVED_NEW_DISPOSABLE_ONLY") {
  throw Error("F5_INVALID_EXECUTION_APPROVAL_NO_DATABASE_INITIALIZED");
}
const suite =
  approval === "APPROVED_NEW_DISPOSABLE_ONLY"
    ? describe.sequential
    : describe.skip;

const migrations = [
  "202610240001_init",
  "202610250002_server_sessions",
  "202610250003_stable_csrf_token",
  "202610260004_master_data_import_preview",
  "202610270005_store_pos_hardening",
  "202610280006_store_sku_integrity",
  "202610290007_store_inventory_idempotency",
  "202611020008_shuttle_end_to_end",
  "202611040009_shuttle_active_subscription_uniqueness",
  "202611080010_shuttle_financial_lifecycle",
  "202611090011_shuttle_financial_tenant_integrity",
  "202611170012_operational_activities",
] as const;
const feature = "ACTIVITY_INSIGHTS_V1";
const forbiddenPorts = new Set([5432, 15436, 15437, 15438]);
type Receipt = {
  version: 1;
  purpose: "NOVO_F5_PERSISTENCE_ONLY";
  runId: string;
  approvalReference: string;
  exclusiveWindowConfirmed: true;
  disposableConfirmed: true;
  approvedAtUtc: string;
  expiresAtUtc: string;
  host: "127.0.0.1";
  port: number;
  database: string;
  role: string;
  schema: "public";
  systemIdentifier: string;
  databaseOid: string;
  serverVersionNum: number;
  serverPort: number;
  postmasterStartedAtUtc: string;
  migrations: { name: string; checksum: string }[];
};
let receipt: Receipt | undefined;
let client: PrismaClient | undefined;
let router: Router | undefined;
let initiallyVerified = false;
let fetchCalls = 0;
let fetchStubbed = false;
let lastWriteWasAuditActorFkFailure = false;
const pending = new Set<Promise<unknown>>();
const tenantIds: string[] = [];
const users: AuthContext[] = [];
const fixtureInput = {
  from: "2026-11-01T00:00:00+07:00",
  to: "2026-11-03T00:00:00+07:00",
  unitCode: "STORE",
};

function guard(condition: unknown, code: string): asserts condition {
  if (!condition) throw Error(code);
}
function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").toUpperCase();
}
function utc(value: unknown): number {
  guard(
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(value),
    "F5_INVALID_UTC",
  );
  const stamp = Date.parse(value);
  guard(Number.isFinite(stamp), "F5_INVALID_UTC");
  return stamp;
}
function windowActive(value: Receipt): void {
  const start = utc(value.approvedAtUtc),
    end = utc(value.expiresAtUtc),
    now = Date.now();
  guard(
    start <= now && now < end && end > start && end - start <= 900_000,
    "F5_APPROVAL_WINDOW_INACTIVE",
  );
}
function readApproval(): { receipt: Receipt; url: string } {
  const path = process.env.NOVO_F5_PERSISTENCE_RECEIPT;
  const hash = process.env.NOVO_F5_PERSISTENCE_RECEIPT_SHA256;
  const rawUrl = process.env.NOVO_F5_PERSISTENCE_URL;
  guard(
    path &&
      isAbsolute(path) &&
      hash &&
      /^[A-Fa-f0-9]{64}$/.test(hash) &&
      rawUrl,
    "F5_MISSING_PINNED_TARGET",
  );
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    throw Error("F5_RECEIPT_UNREADABLE");
  }
  guard(
    bytes.length <= 65536 && digest(bytes) === hash.toUpperCase(),
    "F5_RECEIPT_HASH_MISMATCH",
  );
  let value: Receipt;
  try {
    value = JSON.parse(bytes.toString("utf8")) as Receipt;
  } catch {
    throw Error("F5_INVALID_RECEIPT_JSON");
  }
  guard(
    value && typeof value === "object" && !Array.isArray(value),
    "F5_INVALID_RECEIPT",
  );
  const keys = [
    "version",
    "purpose",
    "runId",
    "approvalReference",
    "exclusiveWindowConfirmed",
    "disposableConfirmed",
    "approvedAtUtc",
    "expiresAtUtc",
    "host",
    "port",
    "database",
    "role",
    "schema",
    "systemIdentifier",
    "databaseOid",
    "serverVersionNum",
    "serverPort",
    "postmasterStartedAtUtc",
    "migrations",
  ];
  guard(
    Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
    "F5_RECEIPT_SHAPE",
  );
  guard(
    value.version === 1 &&
      value.purpose === "NOVO_F5_PERSISTENCE_ONLY" &&
      typeof value.runId === "string" &&
      /^[a-f0-9]{32}$/.test(value.runId),
    "F5_RECEIPT_PURPOSE",
  );
  guard(
    typeof value.approvalReference === "string" &&
      value.approvalReference.trim().length > 0 &&
      value.exclusiveWindowConfirmed === true &&
      value.disposableConfirmed === true,
    "F5_OWNER_CONFIRMATION_REQUIRED",
  );
  guard(
    value.host === "127.0.0.1" &&
      Number.isInteger(value.port) &&
      value.port > 1024 &&
      value.port <= 65535 &&
      !forbiddenPorts.has(value.port),
    "F5_FORBIDDEN_HOST_OR_PORT",
  );
  guard(
    /^novo_f5_persistence_qa_[a-f0-9]{12,32}$/.test(value.database) &&
      value.schema === "public",
    "F5_DISPOSABLE_DATABASE_REQUIRED",
  );
  guard(
    typeof value.role === "string" &&
      /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value.role),
    "F5_ROLE_REQUIRED",
  );
  guard(
    typeof value.systemIdentifier === "string" &&
      /^[1-9][0-9]{0,19}$/.test(value.systemIdentifier) &&
      value.systemIdentifier !== "7708760802101465122" &&
      typeof value.databaseOid === "string" &&
      /^[1-9][0-9]*$/.test(value.databaseOid),
    "F5_NEW_CLUSTER_IDENTITY_REQUIRED",
  );
  guard(
    Number.isInteger(value.serverVersionNum) &&
      value.serverVersionNum >= 170000 &&
      value.serverVersionNum < 180000 &&
      Number.isInteger(value.serverPort) &&
      value.serverPort > 0 &&
      value.serverPort <= 65535,
    "F5_POSTGRES17_REQUIRED",
  );
  utc(value.postmasterStartedAtUtc);
  windowActive(value);
  guard(
    Array.isArray(value.migrations) &&
      value.migrations.length === migrations.length,
    "F5_REVIEWED_HISTORY_REQUIRED",
  );
  for (const [index, name] of migrations.entries()) {
    const entry = value.migrations[index];
    guard(
      entry &&
        Object.keys(entry).length === 2 &&
        entry.name === name &&
        typeof entry.checksum === "string" &&
        /^[A-Fa-f0-9]{64}$/.test(entry.checksum),
      "F5_HISTORY_PIN_SHAPE",
    );
    const local = readFileSync(
      new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url),
    );
    guard(
      digest(local) === entry.checksum.toUpperCase(),
      "F5_LOCAL_MIGRATION_DRIFT",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw Error("F5_URL_REJECTED");
  }
  guard(
    parsed.protocol === "postgresql:" &&
      parsed.hostname === value.host &&
      parsed.port === String(value.port) &&
      parsed.pathname === `/${value.database}` &&
      parsed.username === value.role &&
      !!parsed.password &&
      !parsed.hash,
    "F5_URL_REJECTED",
  );
  guard(
    parsed.search ===
      "?schema=public&connection_limit=1&connect_timeout=5&pool_timeout=5",
    "F5_URL_OPTIONS_REJECTED",
  );
  return { receipt: Object.freeze(value), url: rawUrl };
}

async function identity(
  tx: Prisma.TransactionClient,
  write: boolean,
): Promise<void> {
  guard(receipt, "F5_NO_RECEIPT");
  windowActive(receipt);
  await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
  await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
  const rows = await tx.$queryRaw<
    {
      database: string;
      role: string;
      session_role: string;
      schema: string;
      system: string;
      oid: string;
      version: number;
      port: number;
      started: Date;
      marker: string | null;
      privileged: boolean;
      other_sessions: bigint;
    }[]
  >`
    SELECT current_database() AS database, current_user AS role, session_user AS session_role,
      current_schema() AS schema, s.system_identifier::text AS system, d.oid::text AS oid,
      current_setting('server_version_num')::int AS version, inet_server_port() AS port,
      pg_postmaster_start_time() AS started,
      obj_description(d.oid, 'pg_database') AS marker,
      (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls) AS privileged,
      (SELECT count(*) FROM pg_catalog.pg_stat_activity a WHERE a.datname = current_database()
        AND a.pid <> pg_backend_pid() AND a.backend_type = 'client backend') AS other_sessions
    FROM pg_catalog.pg_control_system() s
    JOIN pg_catalog.pg_database d ON d.datname = current_database()
    JOIN pg_catalog.pg_roles r ON r.rolname = current_user
  `;
  const row = rows[0];
  guard(
    rows.length === 1 &&
      row &&
      row.database === receipt.database &&
      row.role === receipt.role &&
      row.session_role === receipt.role &&
      row.schema === receipt.schema &&
      row.system === receipt.systemIdentifier &&
      row.oid === receipt.databaseOid &&
      row.version === receipt.serverVersionNum &&
      row.port === receipt.serverPort &&
      row.started.getTime() === utc(receipt.postmasterStartedAtUtc) &&
      row.marker === `NOVO_F5_PERSISTENCE_DISPOSABLE:${receipt.runId}` &&
      !row.privileged,
    "F5_DATABASE_IDENTITY_MISMATCH",
  );
  guard(
    !write || row.other_sessions === 0n,
    "F5_EXTERNAL_SESSION_BLOCKS_WRITE",
  );
  const history = await tx.$queryRaw<
    {
      migration_name: string;
      checksum: string;
      finished: boolean;
      rolled_back: boolean;
      logs: string | null;
    }[]
  >`
    SELECT migration_name, checksum, finished_at IS NOT NULL AS finished,
      rolled_back_at IS NOT NULL AS rolled_back, logs
    FROM public."_prisma_migrations" ORDER BY migration_name
  `;
  guard(
    history.length === migrations.length &&
      history.every(
        (h, i) =>
          h.migration_name === receipt!.migrations[i]!.name &&
          h.checksum.toUpperCase() ===
            receipt!.migrations[i]!.checksum.toUpperCase() &&
          h.finished &&
          !h.rolled_back &&
          !h.logs,
      ),
    "F5_DATABASE_HISTORY_REJECTED",
  );
}

async function verified<T>(
  write: boolean,
  action: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  guard(client && receipt, "F5_CLIENT_NOT_APPROVED");
  const work = client.$transaction(
    async (tx) => {
      if (!write) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await identity(tx, write);
      if (write) {
        const lock = await tx.$queryRaw<
          { held: boolean }[]
        >`SELECT pg_try_advisory_xact_lock(1715, 98421) AS held`;
        guard(lock[0]?.held, "F5_OTHER_FIXTURE_WRITER");
        const foreign = await tx.tenant.count({
          where: { id: { notIn: tenantIds } },
        });
        guard(foreign === 0, "F5_NON_FIXTURE_TENANT_BLOCKS_WRITE");
      }
      return action(tx);
    },
    { maxWait: 5000, timeout: 15000 },
  );
  pending.add(work);
  try {
    return await work;
  } catch (error) {
    const failure = error as {
      code?: unknown;
      meta?: { modelName?: unknown; field_name?: unknown };
    };
    if (write)
      lastWriteWasAuditActorFkFailure =
        failure?.code === "P2003" &&
        failure.meta?.modelName === "AuditLog" &&
        typeof failure.meta.field_name === "string" &&
        failure.meta.field_name.includes("actorId");
    throw Error(write ? "F5_GUARDED_WRITE_FAILED" : "F5_GUARDED_READ_FAILED");
  } finally {
    pending.delete(work);
  }
}

function actor(index: number): AuthContext {
  const value = users[index];
  guard(value, "F5_FIXTURE_ACTOR_MISSING");
  return value;
}
type Insight = import("@novo/contracts/activity-insights").ActivityInsight;
type RouteResult = { status: number; data?: unknown };
async function call(
  method: "POST" | "GET",
  principal: AuthContext,
  body: unknown = fixtureInput,
  query: Record<string, string> = {},
): Promise<RouteResult> {
  guard(router && initiallyVerified, "F5_ROUTE_NOT_APPROVED");
  const work = new Promise<RouteResult>((resolve) => {
    const req = {
      method,
      url: "/",
      body,
      query,
      auth: principal,
    } as unknown as Request;
    let status = 200;
    const res = {
      status(value: number) {
        status = value;
        return res;
      },
      json(data: unknown) {
        resolve({ status, data });
        return res;
      },
    } as unknown as Response;
    router!(req, res, (error) => {
      const value = error as { status?: number; name?: string } | undefined;
      resolve({
        status:
          value?.status ??
          (value?.name === "ZodError" ? 400 : error ? 500 : 404),
      });
    });
  });
  pending.add(work);
  try {
    return await work;
  } finally {
    pending.delete(work);
  }
}
function generated(result: RouteResult): { id: string; insight: Insight } {
  expect(result.status).toBe(201);
  const data = result.data as { id: string; insight: Insight };
  expect(data.insight.mode).toBe("AGGREGATE_ONLY");
  expect(data.insight.reason).toBe("DISABLED");
  return data;
}

async function cleanup(): Promise<void> {
  await verified(true, async (tx) => {
    const tenants = await tx.tenant.findMany({
      where: { id: { in: tenantIds } },
      select: { id: true, slug: true, name: true },
    });
    if (!tenants.length) return; // Atomic setup may have rolled back; idempotent.
    guard(
      receipt &&
        tenants.length === 2 &&
        tenants.every((t) => {
          const side = t.id === tenantIds[0] ? "a" : "b";
          return (
            t.slug === `f5-persist-${receipt!.runId}-${side}` &&
            t.name === `Synthetic F5 ${receipt!.runId} ${side}`
          );
        }),
      "F5_CLEANUP_OWNERSHIP_REJECTED",
    );
    // Refuse to cascade-delete any business-domain content outside this fixture.
    const tables = await tx.$queryRaw<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
        AND a.attname = 'tenantId' AND NOT a.attisdropped
    `;
    for (const { name } of tables) {
      guard(
        /^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(name),
        "F5_UNEXPECTED_TABLE_NAME",
      );
      if (
        ["User", "OperationalActivity", "AiInteraction", "AuditLog"].includes(
          name,
        )
      )
        continue;
      const found = await tx.$queryRawUnsafe<{ count: bigint }[]>(
        `SELECT count(*) AS count FROM "public"."${name}" WHERE "tenantId" IN ($1,$2)`,
        tenantIds[0],
        tenantIds[1],
      );
      guard(
        found[0]?.count === 0n,
        "F5_NON_FIXTURE_BUSINESS_DATA_BLOCKS_CLEANUP",
      );
    }
    const records = await tx.aiInteraction.findMany({
      where: { tenantId: { in: tenantIds } },
      select: { id: true, userId: true, feature: true },
    });
    const audits = await tx.auditLog.findMany({
      where: { tenantId: { in: tenantIds } },
      select: { entityId: true, actorId: true, entityType: true, action: true },
    });
    const userIds = users.map((u) => u.id);
    guard(
      records.every(
        (v) => v.feature === feature && v.userId && userIds.includes(v.userId),
      ) &&
        audits.every(
          (v) =>
            v.entityType === "AiInteraction" &&
            v.action === "generate_activity_insight" &&
            !!v.actorId &&
            userIds.includes(v.actorId) &&
            records.some((x) => x.id === v.entityId),
        ),
      "F5_UNKNOWN_RECORD_BLOCKS_CLEANUP",
    );
    const activities = await tx.operationalActivity.findMany({
      where: { tenantId: { in: tenantIds } },
      select: { id: true, createdById: true },
    });
    const storedUsers = await tx.user.findMany({
      where: { tenantId: { in: tenantIds } },
      select: { id: true },
    });
    guard(
      activities.every(
        (v) =>
          v.id.startsWith(`f5-${receipt!.runId}-activity-`) &&
          userIds.includes(v.createdById),
      ) &&
        storedUsers.length === users.length &&
        storedUsers.every((v) => userIds.includes(v.id)),
      "F5_UNKNOWN_FIXTURE_MEMBER",
    );
    await tx.auditLog.deleteMany({
      where: {
        tenantId: { in: tenantIds },
        entityType: "AiInteraction",
        entityId: { in: records.map((v) => v.id) },
      },
    });
    await tx.aiInteraction.deleteMany({
      where: {
        tenantId: { in: tenantIds },
        id: { in: records.map((v) => v.id) },
        feature,
      },
    });
    await tx.operationalActivity.deleteMany({
      where: {
        tenantId: { in: tenantIds },
        id: { in: activities.map((v) => v.id) },
      },
    });
    await tx.user.deleteMany({
      where: { tenantId: { in: tenantIds }, id: { in: userIds } },
    });
    const removed = await tx.tenant.deleteMany({
      where: {
        id: { in: tenantIds },
        slug: { in: tenants.map((t) => t.slug) },
        name: { in: tenants.map((t) => t.name) },
      },
    });
    guard(removed.count === 2, "F5_CLEANUP_TENANT_COUNT");
  });
  await verified(false, async (tx) => {
    const counts = await Promise.all([
      tx.tenant.count(),
      tx.user.count(),
      tx.operationalActivity.count(),
      tx.aiInteraction.count(),
      tx.auditLog.count(),
    ]);
    guard(
      counts.every((n) => n === 0),
      "F5_POSTCHECK_RESIDUE",
    );
  });
}

suite(
  "F5 real persistence — separately approved disposable PostgreSQL ONLY",
  () => {
    beforeAll(async () => {
      const approved = readApproval();
      receipt = approved.receipt;
      tenantIds.push(
        `f5-${receipt.runId}-tenant-a`,
        `f5-${receipt.runId}-tenant-b`,
      );
      const { PrismaClient: Client } = await import("@prisma/client");
      try {
        client = new Client({
          datasources: { db: { url: approved.url } },
          log: [],
          errorFormat: "minimal",
        });
      } catch {
        throw Error("F5_EXPLICIT_CLIENT_INITIALIZATION_FAILED");
      }
      // Identity is READ ONLY on the same explicitly configured client, before writes.
      await verified(false, async (tx) => {
        const counts = await Promise.all([
          tx.tenant.count(),
          tx.user.count(),
          tx.operationalActivity.count(),
          tx.aiInteraction.count(),
          tx.auditLog.count(),
        ]);
        guard(
          counts.every((n) => n === 0),
          "F5_EMPTY_NEW_DATABASE_REQUIRED",
        );
        const fk = await tx.$queryRaw<{ source: string[]; target: string[] }[]>`
        SELECT ARRAY(SELECT a.attname::text FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)) AS source,
          ARRAY(SELECT a.attname::text FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.confrelid AND a.attnum=ANY(c.confkey)) AS target
        FROM pg_catalog.pg_constraint c WHERE c.conname='AuditLog_actorId_fkey' AND c.contype='f' AND c.convalidated
          AND c.conrelid='public."AuditLog"'::regclass AND c.confrelid='public."User"'::regclass
      `;
        guard(
          fk.length === 1 &&
            JSON.stringify(fk[0]!.source) === '["actorId"]' &&
            JSON.stringify(fk[0]!.target) === '["id"]',
          "F5_REAL_AUDIT_FOREIGN_KEY_REQUIRED",
        );
      });
      initiallyVerified = true;
      vi.stubGlobal("fetch", () => {
        fetchCalls++;
        throw Error("F5_EXTERNAL_PROVIDER_FORBIDDEN");
      });
      fetchStubbed = true;
      await verified(true, async (tx) => {
        guard((await tx.tenant.count()) === 0, "F5_FIXTURE_COLLISION");
        for (const [index, side] of ["a", "b"].entries()) {
          const tenantId = tenantIds[index]!;
          await tx.tenant.create({
            data: {
              id: tenantId,
              slug: `f5-persist-${receipt!.runId}-${side}`,
              name: `Synthetic F5 ${receipt!.runId} ${side}`,
            },
            select: { id: true },
          });
          for (const label of index === 0
            ? ["primary", "peer", "viewer"]
            : ["primary"]) {
            const id = `f5-${receipt!.runId}-${side}-${label}`;
            const role = label === "viewer" ? "VIEWER" : "ANALYST";
            const user = await tx.user.create({
              data: {
                id,
                tenantId,
                role,
                name: "Synthetic F5",
                email: `${side}-${label}-${receipt!.runId}@example.test`,
                passwordHash: `not-a-login-hash-${receipt!.runId}`,
              },
              select: {
                id: true,
                tenantId: true,
                name: true,
                email: true,
                role: true,
              },
            });
            users.push(user);
          }
          for (let n = 0; n < (index === 0 ? 3 : 1); n++) {
            await tx.operationalActivity.create({
              data: {
                id: `f5-${receipt!.runId}-activity-${side}-${n}`,
                tenantId,
                createdById: users[index === 0 ? 0 : 3]!.id,
                unitCode: "STORE",
                category: index === 0 && n === 0 ? "INVENTORY" : "SALES",
                noteDeidentified: "Synthetic operational activity only",
                occurredAt: new Date("2026-11-01T02:00:00Z"),
              },
              select: { id: true },
            });
          }
        }
      });
      binding.value = {
        $queryRaw: (sql: Prisma.Sql) =>
          verified(false, (tx) => tx.$queryRaw(sql)),
        $transaction: <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
          verified(true, fn),
        aiInteraction: {
          findMany: (args: Prisma.AiInteractionFindManyArgs) =>
            verified(false, (tx) => tx.aiInteraction.findMany(args)),
        },
      };
      router = (await import("./activity-insights.js")).activityInsightsRouter;
    }, 60000);

    afterAll(async () => {
      let failed = false;
      try {
        await Promise.allSettled([...pending]);
        guard(pending.size === 0, "F5_ACTIVE_WRITER_BLOCKS_CLEANUP");
        if (initiallyVerified) {
          await cleanup();
          await cleanup(); // Idempotency, with independent read-only residue checks.
        }
        guard(fetchCalls === 0, "F5_UNEXPECTED_PROVIDER_ATTEMPT");
      } catch {
        failed = true;
      } finally {
        binding.value = undefined;
        if (fetchStubbed) vi.unstubAllGlobals();
        if (client) {
          try {
            await client.$disconnect();
          } catch {
            failed = true;
          }
        }
      }
      guard(!failed, "F5_CLEANUP_OR_POSTCHECK_FAILED_MANUAL_REVIEW_REQUIRED");
    }, 60000);

    it("persists exact aggregate insight and related real audit, then reloads user history", async () => {
      const result = generated(await call("POST", actor(0)));
      expect(result.insight.aggregate.total).toBe(3);
      expect(result.insight.aggregate.categories).toEqual({
        INVENTORY: 1,
        SALES: 2,
        SERVICE: 0,
        ADMINISTRATION: 0,
      });
      await verified(false, async (tx) => {
        const stored = await tx.aiInteraction.findUniqueOrThrow({
          where: { id: result.id },
        });
        expect(stored).toMatchObject({
          tenantId: tenantIds[0],
          userId: actor(0).id,
          feature,
          model: "aggregate-only-v1",
        });
        expect(JSON.parse(stored.response)).toEqual(result.insight);
        expect(JSON.parse(stored.prompt)).toEqual({
          version: 1,
          aggregate: result.insight.aggregate,
        });
        const audit = await tx.auditLog.findMany({
          where: {
            tenantId: tenantIds[0],
            actorId: actor(0).id,
            entityId: stored.id,
            entityType: "AiInteraction",
            action: "generate_activity_insight",
          },
        });
        expect(audit).toHaveLength(1);
        expect(audit[0]!.after).toEqual({
          mode: "AGGREGATE_ONLY",
          reason: "DISABLED",
          total: 3,
        });
      });
      const history = await call("GET", actor(0));
      expect(history.status).toBe(200);
      expect(
        (history.data as { data: { id: string; insight: Insight }[] }).data,
      ).toContainEqual(
        expect.objectContaining({ id: result.id, insight: result.insight }),
      );
    }, 60000);

    it("rolls back real AiInteraction when the actual AuditLog foreign key rejects its actor", async () => {
      const missingId = `f5-${receipt!.runId}-missing-user`;
      const before = await verified(false, async (tx) => {
        expect(
          await tx.user.findUnique({ where: { id: missingId } }),
        ).toBeNull();
        return {
          records: await tx.aiInteraction.count(),
          audits: await tx.auditLog.count(),
        };
      });
      lastWriteWasAuditActorFkFailure = false;
      expect((await call("POST", { ...actor(0), id: missingId })).status).toBe(
        500,
      );
      // An arbitrary 500/identity failure is not evidence of a real audit rollback.
      expect(lastWriteWasAuditActorFkFailure).toBe(true);
      await verified(false, async (tx) => {
        expect(await tx.aiInteraction.count()).toBe(before.records);
        expect(await tx.auditLog.count()).toBe(before.audits);
        expect(
          await tx.aiInteraction.count({
            where: { tenantId: tenantIds[0], userId: missingId },
          }),
        ).toBe(0);
      });
    }, 60000);

    it("isolates two real tenant aggregates and each principal's persisted history", async () => {
      const a = generated(await call("POST", actor(1)));
      const b = generated(await call("POST", actor(3)));
      expect(a.insight.aggregate.total).toBe(3);
      expect(b.insight.aggregate.total).toBe(1);
      for (const [index, own, foreign] of [
        [1, a.id, b.id],
        [3, b.id, a.id],
      ] as const) {
        const response = await call("GET", actor(index));
        expect(response.status).toBe(200);
        const ids = (response.data as { data: { id: string }[] }).data.map(
          (row) => row.id,
        );
        expect(ids).toContain(own);
        expect(ids).not.toContain(foreign);
      }
      const peerHistory = await call("GET", actor(0));
      expect(
        (peerHistory.data as { data: { id: string }[] }).data.map(
          (row) => row.id,
        ),
      ).not.toContain(a.id);
      expect(
        (await call("GET", actor(0), undefined, { tenantId: tenantIds[1]! }))
          .status,
      ).toBe(400);
    }, 60000);

    it("denies VIEWER before persistence and never releases malformed stored history text", async () => {
      const before = await verified(false, async (tx) =>
        tx.aiInteraction.count(),
      );
      expect((await call("POST", actor(2))).status).toBe(403);
      expect((await call("GET", actor(2))).status).toBe(403);
      await verified(false, async (tx) => {
        expect(await tx.aiInteraction.count()).toBe(before);
      });
      const bad = await verified(true, (tx) =>
        tx.aiInteraction.create({
          data: {
            tenantId: tenantIds[0]!,
            userId: actor(0).id,
            feature,
            prompt: "synthetic-invalid-history-fixture",
            response: "synthetic-malformed-response",
            model: "synthetic",
          },
          select: { id: true },
        }),
      );
      const history = await call("GET", actor(0));
      expect(history.status).toBe(200);
      expect(
        (history.data as { data: { id: string; insight: Insight | null }[] })
          .data,
      ).toContainEqual(expect.objectContaining({ id: bad.id, insight: null }));
      expect(JSON.stringify(history.data)).not.toContain(
        "synthetic-malformed-response",
      );
      expect(fetchCalls).toBe(0);
    }, 60000);
  },
);
