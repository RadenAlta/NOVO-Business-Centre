import bcrypt from "bcryptjs";
import { Prisma, PrismaClient, type UserRole } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const qa = new PrismaClient();
const root = fileURLToPath(new URL("../../../", import.meta.url));
export const containerName = "novo-cp6-qa-pg17";
const expectedVolume = "801f24826579d9cf556b9bde445b03447e2511b0d4fb7b8ca3688aabb67a3905";
const identitySql = `SELECT current_database() AS database, current_user AS role, current_schema() AS schema,
current_setting('server_version_num') AS version, system_identifier::text AS system,
extract(epoch FROM pg_postmaster_start_time())::text AS started FROM pg_catalog.pg_control_system()`;
export type Identity = { database: string; role: string; schema: string; version: string; system: string; started: string };

export function assertQaUrl(value = process.env.DATABASE_URL) {
  if (!value) throw Error("Missing QA URL.");
  const url = new URL(value);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "15436" ||
      decodeURIComponent(url.username) !== "novo_qa" || !url.password || url.pathname !== "/novo_test" ||
      url.search !== "?schema=public" || url.hash || process.env.SHADOW_DATABASE_URL ||
      (process.env.DIRECT_URL && process.env.DIRECT_URL !== value)) throw Error("QA connection allowlist rejected.");
  return url;
}

function docker(args: string[]) {
  return execFileSync("docker", ["--context", "desktop-linux", ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000,
  }).trim();
}

function containerIdentity(): Identity {
  const endpoint = docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}", "desktop-linux"]);
  if (endpoint !== "npipe:////./pipe/dockerDesktopLinuxEngine") throw Error("Unexpected Docker endpoint.");
  const format = '{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Config.Image}},"running":{{json .State.Running}},"health":{{json .State.Health.Status}},"ports":{{json .NetworkSettings.Ports}},"mounts":{{json .Mounts}}}';
  const detail = JSON.parse(docker(["inspect", "--format", format, containerName]));
  const ports = detail.ports["5432/tcp"];
  const mounts = detail.mounts.filter((m: { Destination: string }) => m.Destination === "/var/lib/postgresql/data");
  if (!/^[a-f0-9]{64}$/.test(detail.id) || detail.id !== process.env.NOVO_ACTIVITY_QA_CONTAINER_ID ||
      detail.name !== "/" + containerName || detail.image !== "postgres:17-alpine" || !detail.running ||
      detail.health !== "healthy" || ports.length !== 1 || ports[0].HostIp !== "127.0.0.1" ||
      ports[0].HostPort !== "15436" || mounts.length !== 1 || mounts[0].Type !== "volume" ||
      mounts[0].Name !== expectedVolume) throw Error("QA container identity changed.");
  const shell = 'test "$POSTGRES_USER" = novo_qa; test -n "$POSTGRES_PASSWORD"; export PGPASSWORD="$POSTGRES_PASSWORD" PGOPTIONS="-c default_transaction_read_only=on -c search_path=public"; exec psql -X -w -h 127.0.0.1 -p 5432 -U novo_qa -d novo_test -Atq -v ON_ERROR_STOP=1 -c "$1"';
  return JSON.parse(docker(["exec", detail.id, "sh", "-ec", shell, "novo-activity-qa",
    "SELECT row_to_json(i) FROM (" + identitySql + ") i"]));
}

export function equalIdentity(a: Identity, b: Identity) {
  return (["database", "role", "schema", "version", "system", "started"] as const).every((key) => a[key] === b[key]);
}

export async function verified<T>(write: boolean, action: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  assertQaUrl();
  if (write) assertWriteApproval();
  const expected = containerIdentity();
  if (expected.database !== "novo_test" || expected.role !== "novo_qa" || expected.schema !== "public" ||
      expected.version !== "170012" || expected.system !== "7708760802101465122") throw Error("QA instance rejected.");
  const pinned = process.env.NOVO_ACTIVITY_QA_IDENTITY;
  if (pinned && !equalIdentity(expected, JSON.parse(pinned))) throw Error("QA startup or identity changed.");
  return qa.$transaction(async (tx) => {
    if (!write) await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    const [host] = await tx.$queryRawUnsafe<Identity[]>(identitySql);
    if (!host || !equalIdentity(host, expected)) throw Error("Authenticated Prisma identity differs from container.");
    return action(tx);
  }, { timeout: 30000, maxWait: 10000 });
}

export function runIdentity() {
  const run = process.env.NOVO_E2E_RUN_ID ?? "";
  if (!/^[a-f0-9]{32}$/.test(run)) throw Error("Invalid activity run ID.");
  const record = JSON.parse(readFileSync(resolve(root, "work", "activity-qa-" + run, "run.json"), "utf8"));
  if (record.runId !== run || record.kind !== "activity-qa") throw Error("Missing activity run ownership record.");
  return run;
}

export function assertWriteApproval() {
  if (process.env.NOVO_ACTIVITY_QA_WRITE !== "approved" || process.env.NODE_ENV !== "test" ||
      process.env.E2E_DATABASE_URL !== process.env.DATABASE_URL) throw Error("Mutable activity QA requires explicit approval.");
  return runIdentity();
}

export function fixtureIdentity(run: string, side: "a" | "b") {
  if (!/^[a-f0-9]{32}$/.test(run)) throw Error("Invalid activity run ID.");
  const id = "activity-qa-" + run + "-" + side;
  return { id, slug: id, name: "Synthetic activity QA " + run + " " + side };
}
export const fixtureEmail = (role: UserRole) => role.toLowerCase() + "@activity-qa.invalid";

export async function setup() {
  const run = assertWriteApproval();
  const password = process.env.NOVO_ACTIVITY_QA_PASSWORD;
  if (!password || password.length < 16) throw Error("Missing ephemeral synthetic login password.");
  const hash = await bcrypt.hash(password, 10);
  return verified(true, async (tx) => {
    for (const side of ["a", "b"] as const) {
      const identity = fixtureIdentity(run, side);
      await tx.tenant.create({ data: identity });
      for (const role of ["OWNER", "ADMIN_STAFF", "ANALYST", "AUDITOR", "VIEWER"] as UserRole[]) {
        await tx.user.create({ data: {
          id: identity.id + "-" + role, tenantId: identity.id, role, name: "Synthetic " + role,
          email: fixtureEmail(role), passwordHash: hash,
        } });
      }
    }
    return { setup: "PASS", runId: run };
  });
}

export async function recover() {
  const run = assertWriteApproval();
  if (process.env.NOVO_ACTIVITY_QA_WRITERS_STOPPED !== run) throw Error("Recovery requires proof that this run's job closed.");
  return verified(true, async (tx) => {
    for (const side of ["a", "b"] as const) {
      const identity = fixtureIdentity(run, side);
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${identity.id} FOR UPDATE`;
      const tenant = await tx.tenant.findUnique({ where: { id: identity.id } });
      if (!tenant) continue;
      if (tenant.slug !== identity.slug || tenant.name !== identity.name) throw Error("Recovery tenant marker mismatch.");
      const users = await tx.user.findMany({ where: { tenantId: identity.id }, select: { id: true, role: true, email: true } });
      for (const user of users) {
        if (user.id !== identity.id + "-" + user.role || user.email !== fixtureEmail(user.role) ||
            !["OWNER", "ADMIN_STAFF", "ANALYST", "AUDITOR", "VIEWER"].includes(user.role)) throw Error("Unexpected fixture user.");
      }
      // Refuse cascade deletion into any unrelated business module or provider history.
      for (const table of ["Invoice", "Payment", "Sale", "StockMovement", "ShuttleRoute", "ShuttleSubscription",
        "ShuttleBillingPeriod", "ShuttleSettlement", "Settlement", "MasterDataRecord", "MasterDataImportPreview",
        "CooperativeMember", "Product", "ProductCategory", "CateringOrder", "SavingsAccount",
        "FinancingApplication", "ProcurementRequest", "Attachment", "AiInteraction", "KnowledgeDocument"]) {
        const [row] = await tx.$queryRawUnsafe<{ count: bigint }[]>(
          'SELECT count(*) AS count FROM "' + table + '" WHERE "tenantId" = $1', identity.id);
        if (!row || row.count !== 0n) throw Error("Unexpected non-activity fixture data; manual review required.");
      }
      await tx.operationalActivity.deleteMany({ where: { tenantId: identity.id } });
      await tx.auditLog.deleteMany({ where: { tenantId: identity.id, entityType: { in: ["OperationalActivity", "UserSession"] } } });
      if (await tx.auditLog.count({ where: { tenantId: identity.id } })) throw Error("Unexpected audit type; recovery refused.");
      await tx.userSession.deleteMany({ where: { tenantId: identity.id } });
      await tx.user.deleteMany({ where: { tenantId: identity.id } });
      await tx.tenant.delete({ where: { id: identity.id } });
    }
    return { recovery: "PASS", runId: run };
  });
}

export async function preflight(state: string) {
  if (!["Absent", "Applied"].includes(state)) throw Error("Invalid migration state.");
  return verified(false, async (tx) => {
    const rows = await tx.$queryRawUnsafe<{ migration_name: string; checksum: string; finished_at: Date | null; rolled_back_at: Date | null }[]>(
      'SELECT migration_name, checksum, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY migration_name');
    const directory = resolve(root, "apps/api/prisma/migrations");
    const migrations = readdirSync(directory).filter((name) => /^\d/.test(name)).sort();
    if (migrations.length !== 12 || !migrations.at(-1)?.endsWith("0012_operational_activities")) throw Error("Unexpected local migration set.");
    const completed = rows.filter((row) => row.rolled_back_at === null);
    const count = state === "Absent" ? 11 : 12;
    if (completed.length !== count) throw Error("Unexpected migration count or unresolved migration.");
    for (let i = 0; i < count; i++) {
      const name = migrations[i]!;
      const row = completed[i];
      const hash = createHash("sha256").update(readFileSync(resolve(directory, name, "migration.sql"))).digest("hex");
      if (!row || row.migration_name !== name || !row.finished_at || row.checksum !== hash) throw Error("Migration checksum/state mismatch.");
    }
    const [objects] = await tx.$queryRawUnsafe<{ table_exists: boolean; types: bigint; index_exists: boolean }[]>(
      `SELECT to_regclass('public."OperationalActivity"') IS NOT NULL AS table_exists,
      (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'
      AND t.typname IN ('OperationalActivityCategory','OperationalActivityUnit')) AS types,
      to_regclass('public."User_tenantId_id_key"') IS NOT NULL AS index_exists`);
    if (!objects || objects.table_exists !== (state === "Applied") || objects.index_exists !== (state === "Applied") ||
        objects.types !== (state === "Applied" ? 2n : 0n)) throw Error("Migration object precheck failed.");
    if (state === "Applied") {
      const constraints = await tx.$queryRawUnsafe<{ conname: string; convalidated: boolean }[]>(
        `SELECT conname, convalidated FROM pg_constraint WHERE conrelid='public."OperationalActivity"'::regclass`);
      for (const name of ["OperationalActivity_pkey", "OperationalActivity_revision_positive",
        "OperationalActivity_tenantId_fkey", "OperationalActivity_tenantId_createdById_fkey"]) {
        if (!constraints.some((c) => c.conname === name && c.convalidated)) throw Error("Missing validated activity constraint.");
      }
    }
    const recovery = process.env.NOVO_ACTIVITY_QA_RECOVERY;
    const ownedIds = recovery === process.env.NOVO_E2E_RUN_ID && recovery
      ? [fixtureIdentity(runIdentity(), "a").id, fixtureIdentity(runIdentity(), "b").id] : [];
    const residue = await tx.tenant.count({ where: {
      id: { notIn: ownedIds },
      OR: [{ slug: { startsWith: "e2e-" } }, { slug: { startsWith: "activity-qa-" } }],
    } });
    if (residue !== 0) throw Error("Synthetic tenant residue precheck failed.");
    const [identity] = await tx.$queryRawUnsafe<Identity[]>(identitySql);
    return { identity, migrations: count, migration012: state, syntheticResidue: residue };
  });
}

export async function assertOwned(tx: Prisma.TransactionClient, side: "a" | "b") {
  const identity = fixtureIdentity(runIdentity(), side);
  const row = await tx.tenant.findUnique({ where: { id: identity.id } });
  if (!row || row.name !== identity.name || row.slug !== identity.slug) throw Error("Fixture ownership was not verified.");
  return identity;
}

export async function reconcile(side: "a" | "b", from: Date, to: Date) {
  return verified(false, async (tx) => {
    const { id } = await assertOwned(tx, side);
    return tx.$queryRaw<{ id: string; category: string; occurredAt: Date; unitCode: string }[]>`
      SELECT id, category, "occurredAt", "unitCode" FROM "OperationalActivity"
      WHERE "tenantId" = ${id} AND "occurredAt" >= ${from} AND "occurredAt" < ${to} ORDER BY id`;
  });
}

async function main() {
  const command = process.argv[2];
  const result = command === "preflight" ? await preflight(process.argv[3] ?? "Absent")
    : command === "setup" ? await setup()
    : command === "recover" ? await recover()
    : command === "browser-probe" ? await browserProbe(process.argv[3], process.argv[4])
    : (() => { throw Error("Unknown activity QA command."); })();
  console.log(JSON.stringify(result));
}

async function browserProbe(from?: string, to?: string) {
  assertWriteApproval();
  await verified(false, async (tx) => { await assertOwned(tx, "a"); await assertOwned(tx, "b"); });
  return {
    a: fixtureIdentity(runIdentity(), "a"), b: fixtureIdentity(runIdentity(), "b"),
    email: fixtureEmail("OWNER"),
    rows: from && to ? await reconcile("a", new Date(from), new Date(to)) : [],
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => { console.error("Activity QA guard or operation failed; no credentials are logged."); process.exitCode = 1; })
    .finally(() => qa.$disconnect());
}
