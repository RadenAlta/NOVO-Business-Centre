import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  docker: vi.fn(), record: vi.fn(), transaction: vi.fn(), tenants: [] as { id: string; name: string; slug: string }[],
  failSecond: false, foreignRows: 0n, hostSystem: "7708760802101465122",
}));
vi.mock("node:child_process", () => ({ execFileSync: mocks.docker }));
vi.mock("node:fs", async (original) => ({ ...await original<typeof import("node:fs")>(), readFileSync: mocks.record }));
vi.mock("bcryptjs", () => ({ default: { hash: async () => "synthetic-hash" } }));
vi.mock("@prisma/client", async (original) => ({
  ...await original<typeof import("@prisma/client")>(),
  PrismaClient: class { $transaction = mocks.transaction; },
}));
import { assertQaUrl, equalIdentity, fixtureIdentity, recover, setup, verified } from "./activity-qa.js";

const run = "a".repeat(32);
const identity = { database: "novo_test", role: "novo_qa", schema: "public", version: "170012", system: "7708760802101465122", started: "12345.0" };
const detail = { id: "b".repeat(64), name: "/novo-cp6-qa-pg17", image: "postgres:17-alpine",
  running: true, health: "healthy", ports: { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: "15436" }] },
  mounts: [{ Type: "volume", Name: "801f24826579d9cf556b9bde445b03447e2511b0d4fb7b8ca3688aabb67a3905", Destination: "/var/lib/postgresql/data" }],
};
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  for (const [name, value] of Object.entries({
    DATABASE_URL: "postgresql://novo_qa:synthetic%20password@127.0.0.1:15436/novo_test?schema=public",
    E2E_DATABASE_URL: "postgresql://novo_qa:synthetic%20password@127.0.0.1:15436/novo_test?schema=public",
    NODE_ENV: "test", NOVO_ACTIVITY_QA_WRITE: "approved", NOVO_E2E_RUN_ID: run,
    NOVO_ACTIVITY_QA_CONTAINER_ID: detail.id, NOVO_ACTIVITY_QA_PASSWORD: "SyntheticPassword123!",
    NOVO_ACTIVITY_QA_WRITERS_STOPPED: run, DIRECT_URL: "", SHADOW_DATABASE_URL: "", NOVO_ACTIVITY_QA_IDENTITY: "",
  })) vi.stubEnv(name, value);
  mocks.tenants = [];
  mocks.failSecond = false;
  mocks.foreignRows = 0n;
  mocks.hostSystem = identity.system;
  mocks.record.mockReturnValue(JSON.stringify({ runId: run, kind: "activity-qa" }));
  mocks.docker.mockImplementation((_command, args: string[]) => {
    if (args.includes("context")) return "npipe:////./pipe/dockerDesktopLinuxEngine";
    return JSON.stringify(args.includes("inspect") ? detail : identity);
  });
  mocks.transaction.mockImplementation(async (operation) => {
    const snapshot = structuredClone(mocks.tenants);
    const tx = {
      $executeRawUnsafe: vi.fn(),
      $queryRawUnsafe: async (sql: string) => sql.includes("pg_control_system") ? [{ ...identity, system: mocks.hostSystem }] : [{ count: mocks.foreignRows }],
      $queryRaw: async () => [],
      tenant: {
        create: async ({ data }: { data: typeof identity }) => {
          if (mocks.failSecond && mocks.tenants.length) throw Error("injected setup failure");
          mocks.tenants.push(data as unknown as (typeof mocks.tenants)[number]);
        },
        findUnique: async ({ where }: { where: { id: string } }) => mocks.tenants.find((row) => row.id === where.id),
        delete: async ({ where }: { where: { id: string } }) => { mocks.tenants = mocks.tenants.filter((row) => row.id !== where.id); },
      },
      user: { create: async () => undefined, findMany: async () => [], deleteMany: async () => undefined },
      operationalActivity: { deleteMany: async () => undefined },
      auditLog: { deleteMany: async () => undefined, count: async () => 0 },
      userSession: { deleteMany: async () => undefined },
    };
    try { return await operation(tx); } catch (error) { mocks.tenants = snapshot; throw error; }
  });
});

describe("activity QA fail-closed fixture preparation without PostgreSQL", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("allows password formats supported by PostgreSQL and rejects production/default-port targets", () => {
    expect(assertQaUrl().port).toBe("15436");
    expect(() => assertQaUrl("postgresql://novo_qa:x@localhost:5432/novo?schema=public")).toThrow();
    expect(() => fixtureIdentity("wrong", "a")).toThrow();
  });
  it("rejects changed startup and mismatched Prisma identity before the operation callback", async () => {
    const action = vi.fn();
    vi.stubEnv("NOVO_ACTIVITY_QA_IDENTITY", JSON.stringify({ ...identity, started: "other" }));
    await expect(verified(true, action)).rejects.toThrow("startup");
    expect(mocks.transaction).not.toHaveBeenCalled();
    vi.stubEnv("NOVO_ACTIVITY_QA_IDENTITY", "");
    mocks.hostSystem = "different-instance";
    await expect(verified(true, action)).rejects.toThrow("Prisma identity");
    expect(equalIdentity(identity, { ...identity, system: "other" })).toBe(false);
    expect(action).not.toHaveBeenCalled();
  });
  it("rolls back both tenants when setup fails during the second tenant", async () => {
    mocks.failSecond = true;
    await expect(setup()).rejects.toThrow("setup failure");
    expect(mocks.tenants).toEqual([]);
  });
  it("recovers committed tenants by run markers and remains idempotent", async () => {
    const other = fixtureIdentity("c".repeat(32), "a");
    mocks.tenants = [fixtureIdentity(run, "a"), fixtureIdentity(run, "b"), other];
    await recover();
    await recover();
    expect(mocks.tenants).toEqual([other]);
  });
  it("refuses mismatched ownership, foreign business rows and unverified writer shutdown", async () => {
    mocks.tenants = [{ ...fixtureIdentity(run, "a"), name: "Real tenant" }];
    await expect(recover()).rejects.toThrow("marker");
    expect(mocks.tenants[0]?.name).toBe("Real tenant");
    mocks.tenants = [fixtureIdentity(run, "a")];
    mocks.foreignRows = 1n;
    await expect(recover()).rejects.toThrow("non-activity");
    expect(mocks.tenants).toHaveLength(1);
    vi.stubEnv("NOVO_ACTIVITY_QA_WRITERS_STOPPED", "");
    await expect(recover()).rejects.toThrow("proof");
  });
});
