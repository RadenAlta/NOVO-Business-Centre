import { Prisma } from "@prisma/client";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { assertOwned, assertWriteApproval, fixtureEmail, fixtureIdentity, qa, reconcile, runIdentity, verified } from "./activity-qa.js";
vi.mock("./db.js", async () => ({ prisma: (await import("./activity-qa.js")).qa }));
import { app } from "./app.js";

const enabled = process.env.NOVO_ACTIVITY_QA_WRITE === "approved";
const origin = "http://localhost:5173";
async function login(side: "a" | "b", role: "OWNER" | "ADMIN_STAFF" | "ANALYST" | "AUDITOR" | "VIEWER" = "OWNER") {
  const agent = request.agent(app);
  const response = await agent.post("/api/v1/auth/login").set("Origin", origin).send({
    tenantSlug: fixtureIdentity(runIdentity(), side).slug, email: fixtureEmail(role),
    password: process.env.NOVO_ACTIVITY_QA_PASSWORD,
  }).expect(200);
  expect(response.body.user).toMatchObject({ role, tenantId: fixtureIdentity(runIdentity(), side).id });
  return { agent, csrf: response.body.csrfToken as string };
}
function post(session: Awaited<ReturnType<typeof login>>, body: object) {
  return session.agent.post("/api/v1/activities").set("Origin", origin).set("X-Novo-Csrf", session.csrf).send(body);
}
function patch(session: Awaited<ReturnType<typeof login>>, id: string, category: string, revision: number) {
  return session.agent.patch("/api/v1/activities/" + id + "/category")
    .set("Origin", origin).set("X-Novo-Csrf", session.csrf).send({ category, expectedRevision: revision });
}
const note = { unitCode: "STORE", category: "SALES", noteDeidentified: "Synthetic activity QA note", occurredAt: "2026-11-18T00:00:00+07:00" };

describe.skipIf(!enabled)("activity controlled PostgreSQL integration", () => {
  beforeAll(async () => {
    assertWriteApproval();
    await verified(false, async (tx) => { await assertOwned(tx, "a"); await assertOwned(tx, "b"); });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    expect(typeof qa.$transaction).toBe("function");
  });
  afterAll(() => qa.$disconnect());

  it("creates one activity/audit atomically and denial does not mutate", async () => {
    const a = await login("a");
    const created = await post(a, note).expect(201);
    expect(created.body.revision).toBe(1);
    const audit = await a.agent.get("/api/v1/activities/" + created.body.id + "/audit").expect(200);
    expect(audit.body.data).toHaveLength(1);
    expect(JSON.stringify(audit.body)).not.toContain(note.noteDeidentified);
    await a.agent.post("/api/v1/activities").set("Origin", origin).send(note).expect(403);
    await post(a, { ...note, tenantId: fixtureIdentity(runIdentity(), "b").id }).expect(400);
    const viewer = await login("a", "VIEWER");
    await post(viewer, note).expect(403);
    await viewer.agent.get("/api/v1/activities").expect(403);
    const reader = await login("a", "ANALYST");
    await reader.agent.get("/api/v1/activities").expect(403);
    const staff = await login("a", "ADMIN_STAFF");
    await patch(staff, created.body.id, "SERVICE", 1).expect(403);
    const persisted = await a.agent.get("/api/v1/activities/" + created.body.id).expect(200);
    expect(persisted.body).toMatchObject({ category: "SALES", revision: 1 });
    await a.agent.get("/api/v1/activities/" + created.body.id + "/audit").expect((r) => expect(r.body.data).toHaveLength(1));
  });

  it("rolls back actual router create and correction when transaction audit throws", async () => {
    const a = await login("a");
    const control = await post(a, note).expect(201);
    const before = await qa.operationalActivity.count({ where: { tenantId: fixtureIdentity(runIdentity(), "a").id } });
    const transactionMethod = qa.$transaction;
    const native = transactionMethod.bind(qa);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const intercept = (async (operation: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      native((tx) => operation(new Proxy(tx, {
        get(target, key) {
          if (key === "auditLog") return new Proxy(target.auditLog, {
            get(delegate, property) {
              if (property === "create") return () => { throw Error("Controlled synthetic audit failure"); };
              return Reflect.get(delegate, property);
            },
          });
          return Reflect.get(target, key);
        },
      })))) as typeof qa.$transaction;
    try {
      qa.$transaction = intercept;
      await post(a, { ...note, noteDeidentified: "Synthetic rollback candidate" }).expect(500);
      await patch(a, control.body.id, "SERVICE", 1).expect(500);
    } finally {
      qa.$transaction = transactionMethod;
    }
    expect(qa.$transaction).toBe(transactionMethod);
    expect(await qa.operationalActivity.count({ where: { tenantId: fixtureIdentity(runIdentity(), "a").id } })).toBe(before);
    expect(await qa.operationalActivity.findUnique({ where: { id: control.body.id } })).toMatchObject({ category: "SALES", revision: 1 });
    expect(await qa.auditLog.count({ where: { entityId: control.body.id, action: "correct_category" } })).toBe(0);
  });

  it("allows one of two concurrent corrections and emits exactly one correction audit", async () => {
    const a = await login("a");
    const record = (await post(a, note).expect(201)).body;
    const responses = await Promise.all([patch(a, record.id, "SERVICE", 1), patch(a, record.id, "INVENTORY", 1)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const updated = (await a.agent.get("/api/v1/activities/" + record.id).expect(200)).body;
    expect(updated.revision).toBe(2);
    const audits = (await a.agent.get("/api/v1/activities/" + record.id + "/audit").expect(200)).body.data;
    expect(audits.filter((audit: { action: string }) => audit.action === "correct_category")).toHaveLength(1);
    await patch(a, record.id, updated.category, 2).expect(200);
    expect(await qa.auditLog.count({ where: { tenantId: fixtureIdentity(runIdentity(), "a").id, entityId: record.id } })).toBe(2);
  });

  it("rejects cross-tenant detail, correction, cursor, audit and creator association", async () => {
    const a = await login("a");
    const b = await login("b");
    const record = (await post(a, note).expect(201)).body;
    await b.agent.get("/api/v1/activities/" + record.id).expect(404);
    await patch(b, record.id, "SERVICE", 1).expect(404);
    await b.agent.get("/api/v1/activities/" + record.id + "/audit").expect(404);
    await b.agent.get("/api/v1/activities?cursor=" + record.id).expect(400);
    const page = (await b.agent.get("/api/v1/activities").set("X-Tenant-Id", fixtureIdentity(runIdentity(), "a").id).expect(200)).body;
    expect(page.data.some((row: { id: string }) => row.id === record.id)).toBe(false);
    await expect(verified(true, (tx) => tx.operationalActivity.create({ data: {
      ...note, occurredAt: new Date(note.occurredAt), unitCode: "STORE", category: "SALES",
      tenantId: fixtureIdentity(runIdentity(), "a").id, createdById: fixtureIdentity(runIdentity(), "b").id + "-OWNER",
    } }))).rejects.toBeDefined();
    const staff = await login("a", "ADMIN_STAFF");
    await staff.agent.get("/api/v1/activities/" + record.id + "/audit").expect(403);
    const generic = (await staff.agent.get("/api/v1/audit-logs").expect(200)).body;
    expect(generic.data.every((row: { entityType: string }) => row.entityType !== "OperationalActivity")).toBe(true);
  });

  it("reconciles half-open WIB boundaries against independent raw-row SQL", async () => {
    const from = new Date("2020-01-01T00:00:00+07:00");
    const to = new Date("2020-01-03T00:00:00+07:00");
    await verified(true, async (tx) => {
      const a = await assertOwned(tx, "a");
      const b = await assertOwned(tx, "b");
      for (const [tenantId, time, category, unitCode] of [
        [a.id, "2019-12-31T16:59:59.999Z", "SALES", "SHUTTLE"],
        [a.id, "2019-12-31T17:00:00.000Z", "SALES", "SHUTTLE"],
        [a.id, "2020-01-01T16:59:59.999Z", "SERVICE", "SHUTTLE"],
        [a.id, "2020-01-01T17:00:00.000Z", "INVENTORY", "SHUTTLE"],
        [a.id, "2020-01-02T17:00:00.000Z", "SALES", "SHUTTLE"],
        [b.id, "2020-01-01T17:00:00.000Z", "ADMINISTRATION", "SHUTTLE"],
      ] as const) {
        await tx.operationalActivity.create({ data: {
          tenantId, createdById: tenantId + "-OWNER", unitCode, category,
          noteDeidentified: "Synthetic WIB boundary", occurredAt: new Date(time),
        } });
      }
    });
    const a = await login("a");
    const query = { from: from.toISOString(), to: to.toISOString(), unitCode: "SHUTTLE" };
    const first = (await a.agent.get("/api/v1/activities/aggregate").query(query).expect(200)).body;
    expect(first).toMatchObject({ total: 3, days: [{ day: "2020-01-01", count: 2 }, { day: "2020-01-02", count: 1 }] });
    const rows = (await reconcile("a", from, to)).filter((r) => r.unitCode === "SHUTTLE");
    const expected = { INVENTORY: 0, SALES: 0, SERVICE: 0, ADMINISTRATION: 0 };
    const days: Record<string, number> = {};
    for (const row of rows) {
      expected[row.category as keyof typeof expected]++;
      const day = new Date(row.occurredAt.getTime() + 7 * 3600000).toISOString().slice(0, 10);
      days[day] = (days[day] ?? 0) + 1;
    }
    expect(first.total).toBe(rows.length);
    expect(first.categories).toEqual(expected);
    expect(first.days).toEqual(Object.entries(days).sort().map(([day, count]) => ({ day, count })));
    await patch(a, rows[0]!.id, "ADMINISTRATION", 1).expect(200);
    const after = (await a.agent.get("/api/v1/activities/aggregate").query(query).expect(200)).body;
    expect(after.total).toBe(3);
    expect(after.categories.ADMINISTRATION).toBe(1);
    const b = await login("b");
    expect((await b.agent.get("/api/v1/activities/aggregate").query(query).expect(200)).body).toMatchObject({
      total: 1, categories: { ADMINISTRATION: 1, SALES: 0, SERVICE: 0, INVENTORY: 0 },
    });
  }, 30_000);
});
