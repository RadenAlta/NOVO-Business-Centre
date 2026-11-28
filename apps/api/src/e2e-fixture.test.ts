import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { transactionMock, dockerMock, recordMock } = vi.hoisted(() => ({
  transactionMock: vi.fn(), dockerMock: vi.fn(), recordMock: vi.fn(),
}));
vi.mock("./db.js", () => ({ prisma: { $transaction: transactionMock } }));
vi.mock("node:child_process", async (original) => ({
  ...await original<typeof import("node:child_process")>(), execFileSync: dockerMock,
}));
vi.mock("node:fs", async (original) => ({
  ...await original<typeof import("node:fs")>(), readFileSync: recordMock,
}));

import { cleanupFixture, runFixtureCommand, setupFixture } from "./e2e-fixture.js";

const run = "a".repeat(32);
const otherRun = "b".repeat(32);
const QA_URL = `postgresql://novo_qa:${"A".repeat(64)}@127.0.0.1:15436/novo_test?schema=public`;
const identity = {
  db_name: "novo_test", db_role: "novo_qa", db_schema: "public",
  version_num: "170012", instance_id: "7012345678901234567", started_at: "1700000000.123456",
};
const container = {
  id: "c".repeat(64), name: "/novo-cp6-qa-pg17", running: true, image: "postgres:17-alpine",
  ports: { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: "15436" }] },
  mounts: [{
    Type: "volume", Destination: "/var/lib/postgresql/data",
    Name: "801f24826579d9cf556b9bde445b03447e2511b0d4fb7b8ca3688aabb67a3905",
  }],
};
type Tenant = { id: string; slug: string; name: string };
type Allocation = { settlementTenant: string; paymentTenant: string };
type State = { tenants: Tenant[]; allocations: Allocation[]; writes: string[] };

function ownedTenant(runId: string, id: string): Tenant {
  const slug = `e2e-${runId}-000000000000a`;
  return { id, slug, name: `Fixture E2E ${slug}` };
}

function database(failAt?: string, hostIdentity = identity) {
  let state: State = { tenants: [], allocations: [], writes: [] };
  let nextId = 0;
  transactionMock.mockImplementation(async (callback) => {
    const draft = structuredClone(state);
    function write(step: string) {
      draft.writes.push(step);
      if (step === failAt) throw new Error(`Injected failure at ${step}`);
    }
    function deleteDependents(step: string) {
      return async ({ where }: { where: { tenantId: { in: string[] } } }) => {
        expect(where.tenantId.in.length).toBeGreaterThan(0);
        expect(where.tenantId.in).not.toContain("c".repeat(25));
        write(step);
      };
    }
    const transaction = {
      $queryRawUnsafe: async () => [hostIdentity],
      tenant: {
        create: async ({ data }: { data: Omit<Tenant, "id"> & { users?: { create: { email: string }[] } } }) => {
          const tenant = { id: `c${String(++nextId).padStart(24, "0")}`, slug: data.slug, name: data.name };
          draft.tenants.push(tenant);
          write(data.users ? "base tenant" : "comparison tenant");
          return { ...tenant, users: data.users?.create.map(({ email }) => ({ id: "user", email })) };
        },
        findMany: async ({ where }: { where: { id?: { in: string[] }; slug?: { startsWith: string } } }) =>
          draft.tenants.filter((tenant) => where.id
            ? where.id.in.includes(tenant.id)
            : tenant.slug.startsWith(where.slug!.startsWith)),
        deleteMany: async ({ where }: { where: { OR: Tenant[] } }) => {
          const count = draft.tenants.length;
          draft.tenants = draft.tenants.filter((tenant) => !where.OR.some(
            ({ id, slug, name }) => tenant.id === id && tenant.slug === slug && tenant.name === name,
          ));
          write("tenant cleanup");
          return { count: count - draft.tenants.length };
        },
      },
      shuttleRoute: {
        create: async () => { write("route"); return { id: "route" }; },
        findUniqueOrThrow: async () => ({ code: "E2E", name: "Synthetic route" }),
      },
      masterDataRecord: {
        create: async () => { write("rider"); return { id: "rider" }; },
      },
      shuttleSubscription: {
        create: async () => { write("subscription"); return { id: "subscription" }; },
        findFirstOrThrow: async () => ({ id: "subscription", routeId: "route" }),
        deleteMany: deleteDependents("subscription cleanup"),
      },
      user: {
        findFirstOrThrow: async () => ({ id: "owner" }),
        create: async ({ data }: { data: { email: string; role: string } }) => {
          write(data.role);
          return { email: data.email };
        },
      },
      shuttleBillingPeriod: {
        create: async () => { write("period"); return { id: "period" }; },
      },
      invoice: {
        create: async ({ data }: { data: { shuttleBillingPeriodId?: string } }) => {
          write(data.shuttleBillingPeriodId ? "cashier invoice" : "comparison invoice");
          return { id: "invoice" };
        },
        deleteMany: deleteDependents("invoice cleanup"),
      },
      payment: { deleteMany: deleteDependents("payment cleanup") },
      shuttleSettlement: { deleteMany: deleteDependents("settlement cleanup") },
      shuttleSettlementPayment: {
        deleteMany: async ({ where }: { where: {
          settlement: { tenantId: { in: string[] } };
          payment: { tenantId: { in: string[] } };
        } }) => {
          draft.allocations = draft.allocations.filter((allocation) =>
            !where.settlement.tenantId.in.includes(allocation.settlementTenant)
            || !where.payment.tenantId.in.includes(allocation.paymentTenant));
          write("allocation cleanup");
        },
      },
    };
    const result = await callback(transaction);
    state = draft;
    return result;
  });
  return () => state;
}

beforeEach(() => {
  transactionMock.mockReset();
  recordMock.mockReset().mockReturnValue(run);
  dockerMock.mockReset().mockImplementation((_file: string, args: string[]) => {
    if (args[0] === "context") return "npipe:////./pipe/dockerDesktopLinuxEngine";
    if (args[2] === "container") return JSON.stringify(container);
    if (args[2] === "exec" && args[3] === container.id) return JSON.stringify(identity);
    throw new Error("Unexpected Docker command in test.");
  });
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("NOVO_E2E_QA_CONTAINER", "novo-cp6-qa-pg17");
  vi.stubEnv("NOVO_E2E_RUN_ID", run);
  vi.stubEnv("DATABASE_URL", QA_URL);
  vi.stubEnv("E2E_DATABASE_URL", QA_URL);
  vi.stubEnv("DIRECT_URL", undefined);
  vi.stubEnv("SHADOW_DATABASE_URL", undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("E2E fixture recovery without PostgreSQL", () => {
  it.each(["base tenant", "route", "rider", "subscription", "CASHIER", "period", "cashier invoice", "comparison tenant", "comparison invoice"])(
    "does not commit either tenant or any setup writes after a failure at %s",
    async (step) => {
      const state = database(step);
      await expect(setupFixture(run, "create-cashier")).rejects.toThrow(`Injected failure at ${step}`);
      expect(transactionMock).toHaveBeenCalledTimes(1);
      expect(state()).toEqual({ tenants: [], allocations: [], writes: [] });
    },
  );

  it("recovers both committed tenants without receiving the setup JSON and is idempotent", async () => {
    const state = database();
    state().tenants.push(ownedTenant(otherRun, "c".repeat(25)));
    await setupFixture(run, "create-cashier"); // Simulate losing the result after commit.
    const [other, base, comparison] = state().tenants;
    expect(base?.slug).toMatch(new RegExp(`^e2e-${run}-[a-f0-9]{12}a$`));
    expect(comparison?.slug).toBe(`${base?.slug.slice(0, -1)}b`);
    state().allocations.push(
      { settlementTenant: base!.id, paymentTenant: comparison!.id },
      { settlementTenant: other!.id, paymentTenant: other!.id },
    );
    await cleanupFixture(run);
    expect(state().tenants).toEqual([other]);
    expect(state().allocations).toEqual([{ settlementTenant: other!.id, paymentTenant: other!.id }]);
    expect(state().writes.slice(-6)).toEqual([
      "allocation cleanup", "payment cleanup", "invoice cleanup", "settlement cleanup", "subscription cleanup", "tenant cleanup",
    ]);
    const afterFirstCleanup = structuredClone(state());
    await cleanupFixture(run);
    expect(state()).toEqual(afterFirstCleanup);
  });

  it("refuses IDs from a different run or a tenant with a mismatched name marker", async () => {
    const state = database();
    const other = ownedTenant(otherRun, "c".repeat(25));
    const impostor = { ...ownedTenant(run, "d".repeat(25)), name: "Actual tenant" };
    state().tenants.push(other, impostor);
    await expect(cleanupFixture(run, [other.id])).rejects.toThrow("not owned by this fixture run");
    await expect(cleanupFixture(run)).rejects.toThrow("not owned by this fixture run");
    expect(state().tenants).toEqual([other, impostor]);
    expect(state().writes).toEqual([]);
  });

  it("propagates cleanup failures and leaves all data intact on rollback", async () => {
    const state = database("tenant cleanup");
    const fixture = await setupFixture(run, "create");
    state().allocations.push({ settlementTenant: fixture.tenantId, paymentTenant: fixture.tenantId });
    const beforeCleanup = structuredClone(state());
    await expect(cleanupFixture(run, [fixture.tenantId])).rejects.toThrow("Injected failure at tenant cleanup");
    expect(state()).toEqual(beforeCleanup);
  });

  it("rejects non-QA and invalid run identities before starting a transaction", async () => {
    await expect(setupFixture("bad-run", "create")).rejects.toThrow("Invalid E2E run ID");
    vi.stubEnv("DATABASE_URL", QA_URL.replace(":15436", ":5432"));
    await expect(cleanupFixture(run)).rejects.toThrow("verified disposable CP6 QA");
    expect(transactionMock).not.toHaveBeenCalled();
  });

  it.each([
    { command: "create", args: [] },
    { command: "create-cashier", args: [] },
    { command: "cleanup", args: ["d".repeat(25)] },
    { command: "recover", args: [] },
  ])(
    "fails closed for CLI $command without a launcher run record",
    async ({ command, args }) => {
      recordMock.mockImplementation(() => { throw new Error("missing"); });
      await expect(runFixtureCommand([command, ...args])).rejects.toThrow("matching acceptance run record");
      expect(dockerMock).not.toHaveBeenCalled();
      expect(transactionMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    { name: "/different-container" },
    { mounts: [{ ...container.mounts[0], Name: "different-volume" }] },
  ])("rejects incorrect Docker metadata without a Prisma transaction", async (override) => {
    dockerMock.mockReturnValueOnce("npipe:////./pipe/dockerDesktopLinuxEngine")
      .mockReturnValueOnce(JSON.stringify({ ...container, ...override }));
    await expect(runFixtureCommand(["create"])).rejects.toThrow("container, image, binding or volume");
    expect(transactionMock).not.toHaveBeenCalled();
  });

  it("rejects the wrong host instance before writing within the transaction", async () => {
    const state = database(undefined, { ...identity, instance_id: "8012345678901234567" });
    await expect(runFixtureCommand(["create-cashier"])).rejects.toThrow("identity differs");
    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(state().writes).toEqual([]);
  });

  it("requires a matching run ID and invokes the verified recovery CLI", async () => {
    const state = database();
    await expect(setupFixture(otherRun, "create")).rejects.toThrow("matching acceptance run record");
    expect(transactionMock).not.toHaveBeenCalled();
    vi.stubEnv("NOVO_E2E_RUN_ID", otherRun);
    await expect(runFixtureCommand(["recover"])).rejects.toThrow("matching acceptance run record");
    expect(transactionMock).not.toHaveBeenCalled();
    vi.stubEnv("NOVO_E2E_RUN_ID", run);
    await setupFixture(run, "create");
    await runFixtureCommand(["recover"]);
    expect(state().tenants).toEqual([]);
  });

  it("fails closed if Docker is unavailable", async () => {
    dockerMock.mockImplementation(() => { throw new Error("restricted"); });
    await expect(runFixtureCommand(["recover"])).rejects.toThrow("Unable to verify disposable QA via Docker");
    expect(transactionMock).not.toHaveBeenCalled();
  });

  it("fails closed if the strong identity query is denied on the Prisma connection", async () => {
    transactionMock.mockImplementation(async (callback) => callback({
      $queryRawUnsafe: async () => { throw new Error("permission denied"); },
    }));
    await expect(runFixtureCommand(["recover"])).rejects.toThrow("Unable to verify the PostgreSQL instance");
    expect(transactionMock).toHaveBeenCalledTimes(1);
  });
});
