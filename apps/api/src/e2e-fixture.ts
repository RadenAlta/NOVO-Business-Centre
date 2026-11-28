import bcrypt from "bcryptjs";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Prisma } from "@prisma/client";

import { prisma } from "./db.js";

type E2eFixture = {
  tenantId: string;
  tenantSlug: string;
  email: string;
  password: string;
  viewerEmail: string;
  viewerPassword: string;
  routeName: string;
  subscriptionRiderName: string;
};

type ActivityClassificationState = {
  classificationAuditCount: number;
  classificationAuditAfter: unknown[];
  aiInteractionCount: number;
  invoiceCount: number;
  shuttleSettlementCount: number;
  stockMovementCount: number;
};

type CashierE2eFixture = E2eFixture & {
  cleanupTenantIds: string[];
  cashierEmail: string;
  cashierPassword: string;
  financeEmail: string;
  financePassword: string;
  invoiceId: string;
  invoiceNo: string;
  foreignInvoiceId: string;
  foreignInvoiceNo: string;
};

function assertDisposableE2eDatabase(): void {
  const databaseUrl = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("E2E fixture requires a PostgreSQL DATABASE_URL.");
  }
  const databaseName = parsed.pathname.replace(/^\//, "");
  if (
    process.env.NODE_ENV !== "test"
    || process.env.NOVO_E2E_QA_CONTAINER !== "novo-cp6-qa-pg17"
    || !process.env.E2E_DATABASE_URL
    || process.env.E2E_DATABASE_URL !== process.env.DATABASE_URL
    || Boolean(process.env.SHADOW_DATABASE_URL)
    || (Boolean(process.env.DIRECT_URL) && process.env.DIRECT_URL !== databaseUrl)
    || parsed.protocol !== "postgresql:"
    || parsed.hostname !== "127.0.0.1"
    || parsed.port !== "15436"
    || parsed.username !== "novo_qa"
    || !/^[A-F0-9]{64}$/.test(parsed.password)
    || databaseName !== "novo_test"
    || parsed.search !== "?schema=public"
    || parsed.hash !== ""
  ) {
    throw new Error("E2E fixture requires the verified disposable CP6 QA connection at 127.0.0.1:15436/novo_test.");
  }
}

function assertRunId(runId: string): void {
  if (!/^[a-f0-9]{32}$/.test(runId)) throw new Error("Invalid E2E run ID.");
}

const qaContainer = "novo-cp6-qa-pg17";
const qaVolume = "801f24826579d9cf556b9bde445b03447e2511b0d4fb7b8ca3688aabb67a3905";
const identitySql = `SELECT current_database()::text AS db_name, current_user::text AS db_role,
  current_schema()::text AS db_schema, current_setting('server_version_num') AS version_num,
  system_identifier::text AS instance_id, extract(epoch FROM pg_postmaster_start_time())::text AS started_at
  FROM pg_catalog.pg_control_system()`;

type QaIdentity = {
  db_name: string; db_role: string; db_schema: string; version_num: string; instance_id: string; started_at: string;
};

function verifiedContainerIdentity(runId: string): QaIdentity {
  assertDisposableE2eDatabase();
  assertRunId(runId);
  try {
    const record = new URL(`../../../work/e2e-run-${runId}.log`, import.meta.url);
    if (process.env.NOVO_E2E_RUN_ID !== runId || readFileSync(record, "utf8").trim() !== runId) {
      throw new Error();
    }
  } catch {
    throw new Error("Fixture operation requires a matching acceptance run record.");
  }

  function docker(args: string[]): string {
    try {
      return execFileSync("docker", args, {
        encoding: "utf8", timeout: 10_000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    } catch {
      throw new Error("Unable to verify disposable QA via Docker.");
    }
  }
  function dockerJson(args: string[]) {
    const output = docker(args);
    try {
      return JSON.parse(output);
    } catch {
      throw new Error("Unexpected metadata from disposable QA verification.");
    }
  }

  const endpoint = docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}", "desktop-linux"]);
  if (endpoint !== "npipe:////./pipe/dockerDesktopLinuxEngine") {
    throw new Error("Unexpected Docker Desktop Linux endpoint.");
  }
  const format = '{"id":{{json .Id}},"name":{{json .Name}},"running":{{json .State.Running}},"image":{{json .Config.Image}},"ports":{{json .NetworkSettings.Ports}},"mounts":{{json .Mounts}}}';
  const target = dockerJson(["--context", "desktop-linux", "container", "inspect", "--format", format, qaContainer]);
  const ports = target.ports?.["5432/tcp"];
  const mounts = target.mounts?.filter((mount: { Destination: string }) => mount.Destination === "/var/lib/postgresql/data");
  if (
    !/^[a-f0-9]{64}$/.test(target.id) || target.name !== `/${qaContainer}` || target.running !== true
    || target.image !== "postgres:17-alpine"
    || ports?.length !== 1 || ports[0].HostIp !== "127.0.0.1" || ports[0].HostPort !== "15436"
    || mounts?.length !== 1 || mounts[0].Type !== "volume" || mounts[0].Name !== qaVolume
  ) {
    throw new Error("Disposable QA container, image, binding or volume does not match.");
  }

  // Authenticate inside the inspected container. Neither credentials nor command errors are relayed.
  const psql = 'PGPASSWORD="$POSTGRES_PASSWORD" PGOPTIONS="-c default_transaction_read_only=on -c search_path=public" exec psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 5432 -U novo_qa -d novo_test -Atq -c "$1"';
  const identity: QaIdentity = dockerJson([
    "--context", "desktop-linux", "exec", target.id, "sh", "-c", psql, "novo-qa-identity",
    `SELECT row_to_json(identity) FROM (${identitySql}) AS identity`,
  ]);
  if (
    identity.db_name !== "novo_test" || identity.db_role !== "novo_qa" || identity.db_schema !== "public"
    || !/^17[0-9]{4}$/.test(identity.version_num) || !/^[1-9][0-9]{0,19}$/.test(identity.instance_id)
    || !/^[0-9]+(?:\.[0-9]+)?$/.test(identity.started_at)
  ) throw new Error("Disposable QA PostgreSQL identity could not be established.");
  return identity;
}

async function withVerifiedQa<T>(runId: string, operation: (transaction: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const expected = verifiedContainerIdentity(runId);
  return prisma.$transaction(async (transaction) => {
    let identities: QaIdentity[];
    try {
      identities = await transaction.$queryRawUnsafe<QaIdentity[]>(identitySql);
    } catch {
      throw new Error("Unable to verify the PostgreSQL instance on the Prisma transaction connection.");
    }
    const actual = identities[0];
    if (identities.length !== 1 || !actual
        || (Object.keys(expected) as (keyof QaIdentity)[]).some((key) => actual[key] !== expected[key])) {
      throw new Error("Prisma transaction PostgreSQL identity differs from verified disposable QA.");
    }
    return operation(transaction);
  });
}

function fixtureName(slug: string): string {
  return `Fixture E2E ${slug}`;
}

function ownsTenant(runId: string, tenant: { slug: string; name: string }): boolean {
  return new RegExp(`^e2e-${runId}-[a-f0-9]{12}[ab]$`).test(tenant.slug)
    && tenant.name === fixtureName(tenant.slug);
}

async function createFixture(transaction: Prisma.TransactionClient, runId: string): Promise<E2eFixture> {
  const suffix = randomBytes(6).toString("hex");
  const tenantSlug = `e2e-${runId}-${suffix}a`;
  const email = `owner-${suffix}@example.test`;
  const password = "SyntheticE2ePass123!";
  const viewerEmail = `viewer-${suffix}@example.test`;
  const viewerPassword = "SyntheticViewerPass123!";
  const routeName = `Rute E2E ${suffix}`;
  const subscriptionRiderName = `Siswa E2E ${suffix}`;
  const passwordHash = await bcrypt.hash(password, 4);

  const tenant = await transaction.tenant.create({
    data: {
      name: fixtureName(tenantSlug),
      slug: tenantSlug,
      users: {
        create: [
          {
            name: "Owner E2E Sintetis",
            email,
            passwordHash,
            role: "SUPER_ADMIN",
          },
          {
            name: "Viewer E2E Sintetis",
            email: viewerEmail,
            passwordHash: await bcrypt.hash(viewerPassword, 4),
            role: "VIEWER",
          },
        ],
      },
    },
    include: { users: { select: { id: true, email: true } } },
  });
  const owner = tenant.users.find((user) => user.email === email);
  if (!owner) throw new Error("Synthetic E2E owner was not created.");

  const route = await transaction.shuttleRoute.create({
    data: {
      tenantId: tenant.id,
      code: `E2E-${suffix.slice(-6).toUpperCase()}`,
      name: routeName,
      stops: ["Terminal Sintetis", "Sekolah Sintetis"],
      monthlyRate: 100_000,
    },
  });
  const rider = await transaction.masterDataRecord.create({
    data: {
      tenantId: tenant.id,
      type: "STUDENT",
      identifier: `E2E-STUDENT-${suffix}`,
      fullName: subscriptionRiderName,
    },
  });
  await transaction.shuttleSubscription.create({
    data: {
      tenantId: tenant.id,
      routeId: route.id,
      studentIdentityId: rider.id,
      startDate: new Date("2026-11-01T00:00:00.000Z"),
    },
  });
  return {
    tenantId: tenant.id,
    tenantSlug,
    email,
    password,
    viewerEmail,
    viewerPassword,
    routeName,
    subscriptionRiderName,
  };
}

async function getActivityClassificationState(runId: string, tenantId: string): Promise<ActivityClassificationState> {
  assertDisposableE2eDatabase();
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { slug: true, name: true },
  });
  if (!tenant || !ownsTenant(runId, tenant)) {
    throw new Error("F4 state inspection accepts only a fixture tenant owned by this run.");
  }

  const [audits, aiInteractionCount, invoiceCount, shuttleSettlementCount, stockMovementCount] = await Promise.all([
    prisma.auditLog.findMany({
      where: { tenantId, action: "suggest_activity_category" },
      select: { after: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.aiInteraction.count({ where: { tenantId } }),
    prisma.invoice.count({ where: { tenantId } }),
    prisma.shuttleSettlement.count({ where: { tenantId } }),
    prisma.stockMovement.count({ where: { tenantId } }),
  ]);

  return {
    classificationAuditCount: audits.length,
    classificationAuditAfter: audits.map((audit) => audit.after),
    aiInteractionCount,
    invoiceCount,
    shuttleSettlementCount,
    stockMovementCount,
  };
}

async function createCashierFixture(transaction: Prisma.TransactionClient, runId: string): Promise<CashierE2eFixture> {
  const base = await createFixture(transaction, runId);
  const owner = await transaction.user.findFirstOrThrow({
    where: { tenantId: base.tenantId, email: base.email },
    select: { id: true },
  });
  const subscription = await transaction.shuttleSubscription.findFirstOrThrow({
    where: { tenantId: base.tenantId },
    select: { id: true, routeId: true },
  });
  const suffix = randomBytes(6).toString("hex");
  const cashierPassword = "SyntheticCashierPass123!";
  const financePassword = "SyntheticFinancePass123!";
  const cashier = await transaction.user.create({
    data: {
      tenantId: base.tenantId,
      name: "Cashier E2E Sintetis",
      email: `cashier-${suffix}@example.test`,
      passwordHash: await bcrypt.hash(cashierPassword, 4),
      role: "CASHIER",
    },
  });
  const finance = await transaction.user.create({
    data: {
      tenantId: base.tenantId,
      name: "Finance E2E Sintetis",
      email: `finance-${suffix}@example.test`,
      passwordHash: await bcrypt.hash(financePassword, 4),
      role: "FINANCE_OFFICER",
    },
  });
  const route = await transaction.shuttleRoute.findUniqueOrThrow({ where: { id: subscription.routeId } });
  const startsAt = new Date("2026-11-01T00:00:00.000Z");
  const endsAt = new Date("2026-12-01T00:00:00.000Z");
  const finalizedAt = new Date("2026-11-01T08:00:00.000Z");
  const period = await transaction.shuttleBillingPeriod.create({
    data: {
      tenantId: base.tenantId,
      startsAt,
      endsAt,
      status: "FINALIZED",
      finalizedAt,
      finalizedById: owner.id,
    },
  });
  const invoiceNo = `E2E-CASH-${suffix}`.toUpperCase();
  const invoice = await transaction.invoice.create({
    data: {
      tenantId: base.tenantId,
      subscriptionId: subscription.id,
      shuttleBillingPeriodId: period.id,
      invoiceNo,
      description: "Synthetic Cashier E2E invoice",
      amount: 100_000,
      status: "ISSUED",
      dueDate: new Date("2026-11-15T00:00:00.000Z"),
      issuedAt: finalizedAt,
      finalizedAt,
      finalizedById: owner.id,
      routeCodeSnapshot: route.code,
      routeNameSnapshot: route.name,
      rateSnapshot: 100_000,
      proratedDays: 30,
      periodDays: 30,
    },
  });
  const foreignSlug = `${base.tenantSlug.slice(0, -1)}b`;
  const foreignTenant = await transaction.tenant.create({
    data: { name: fixtureName(foreignSlug), slug: foreignSlug },
  });
  const foreignInvoiceNo = `E2E-FOREIGN-${suffix}`.toUpperCase();
  const foreignInvoice = await transaction.invoice.create({
    data: {
      tenantId: foreignTenant.id,
      invoiceNo: foreignInvoiceNo,
      description: "Foreign synthetic invoice",
      amount: 100_000,
      status: "ISSUED",
      issuedAt: finalizedAt,
    },
  });
  return {
    ...base,
    cleanupTenantIds: [base.tenantId, foreignTenant.id],
    cashierEmail: cashier.email,
    cashierPassword,
    financeEmail: finance.email,
    financePassword,
    invoiceId: invoice.id,
    invoiceNo,
    foreignInvoiceId: foreignInvoice.id,
    foreignInvoiceNo,
  };
}

export function setupFixture(runId: string, kind: "create" | "create-cashier"): Promise<E2eFixture> {
  return withVerifiedQa(runId, (transaction) => kind === "create"
    ? createFixture(transaction, runId)
    : createCashierFixture(transaction, runId));
}

export async function cleanupFixture(runId: string, tenantIds?: string[]): Promise<void> {
  assertDisposableE2eDatabase();
  assertRunId(runId);
  const requestedTenantIds = tenantIds && [...new Set(tenantIds)];
  if (requestedTenantIds?.some((tenantId) => !/^[a-z0-9]{20,40}$/.test(tenantId))) {
    throw new Error("E2E cleanup accepts only generated tenant identifiers.");
  }

  await withVerifiedQa(runId, async (transaction) => {
    const tenants = await transaction.tenant.findMany({
      where: requestedTenantIds
        ? { id: { in: requestedTenantIds } }
        : { slug: { startsWith: `e2e-${runId}-` } },
      select: { id: true, slug: true, name: true },
    });
    if (tenants.some((tenant) => !ownsTenant(runId, tenant))) {
      throw new Error("E2E cleanup refuses a tenant that is not owned by this fixture run.");
    }
    const verifiedTenantIds = tenants.map((tenant) => tenant.id);
    if (!verifiedTenantIds.length) return;

    // ShuttleSettlementPayment.paymentId is ON DELETE RESTRICT. Both relation
    // filters are required: an invalid cross-tenant junction can never cause a
    // fixture cleanup to delete another tenant's allocation.
    await transaction.shuttleSettlementPayment.deleteMany({
      where: {
        settlement: { tenantId: { in: verifiedTenantIds } },
        payment: { tenantId: { in: verifiedTenantIds } },
      },
    });

    // Remove children of RESTRICT relations before deleting fixture tenants.
    // In particular, an invoice can prevent the deletion of its billing period.
    const where = { tenantId: { in: verifiedTenantIds } };
    await transaction.payment.deleteMany({ where });
    await transaction.invoice.deleteMany({ where });
    await transaction.shuttleSettlement.deleteMany({ where });
    await transaction.shuttleSubscription.deleteMany({ where });

    const deleted = await transaction.tenant.deleteMany({
      where: { OR: tenants.map(({ id, slug, name }) => ({ id, slug, name })) },
    });
    if (deleted.count !== tenants.length) throw new Error("Fixture ownership changed during cleanup.");
  });
}

export async function runFixtureCommand(args: string[]): Promise<void> {
  const [command, ...values] = args;
  const runId = process.env.NOVO_E2E_RUN_ID ?? "";
  assertRunId(runId);
  if ((command === "create" || command === "create-cashier") && !values.length) {
    process.stdout.write(JSON.stringify(await setupFixture(runId, command)));
    return;
  }
  if (command === "cleanup" && values.length) {
    await cleanupFixture(runId, values);
    return;
  }
  if (command === "recover" && !values.length) {
    await cleanupFixture(runId);
    return;
  }
  if (command === "f4-state" && values.length === 1) {
    process.stdout.write(JSON.stringify(await getActivityClassificationState(runId, values[0] ?? "")));
    return;
  }
  throw new Error("Usage: e2e-fixture.ts create | create-cashier | f4-state <tenant-id> | cleanup <tenant-id...> | recover");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runFixtureCommand(process.argv.slice(2)).finally(() => prisma.$disconnect()).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "E2E fixture failed.";
    process.stderr.write(`${message.replace(/postgres(?:ql)?:\/\/[^\s"'\x60]+/gi, "[redacted database URL]")}\n`);
    process.exitCode = 1;
  });
}
