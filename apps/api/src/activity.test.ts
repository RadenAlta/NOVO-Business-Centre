import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { canManageActivity } from "@novo/contracts/activity";
import { activityRouter } from "./activity.js";
import { HttpError } from "./lib.js";
import type { AuthenticatedRequest } from "./types.js";

const db = vi.hoisted(() => ({
  operationalActivity: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  auditLog: { create: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));
vi.mock("./db.js", () => ({ prisma: db }));

const at = "2026-11-17T17:00:00.000Z";
const input = { noteDeidentified: "Catatan sintetis", unitCode: "STORE", category: "SALES", occurredAt: at };
const record = { ...input, occurredAt: new Date(at), id: "a1", revision: 1 };

function http(role: AuthenticatedRequest["auth"]["role"] = "OWNER", tenantId = "tenant-a") {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as AuthenticatedRequest).auth = { role, tenantId, id: "actor", email: "fake@example.test", name: "Synthetic" };
    next();
  });
  app.use("/activities", activityRouter);
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500;
    res.status(status).json({ code: error instanceof HttpError ? error.code : undefined });
  });
  return request(app);
}

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((fn) => fn(db));
});

describe("activity HTTP contract without PostgreSQL", () => {
  it("uses an explicit permission matrix without inherited writes", () => {
    expect(canManageActivity("ADMIN_STAFF", "create")).toBe(true);
    expect(canManageActivity("ADMIN_STAFF", "correct")).toBe(false);
    expect(canManageActivity("CHAIRMAN", "create")).toBe(false);
    expect(canManageActivity("TREASURER", "aggregate")).toBe(false);
    expect(canManageActivity("AUDITOR", "audit")).toBe(true);
    expect(canManageActivity("VIEWER", "history")).toBe(false);
  });

  it("rejects spoofed tenant input and unauthorized actions before I/O", async () => {
    await http().post("/activities").send({ ...input, tenantId: "tenant-b" }).expect(400);
    await http("CHAIRMAN").post("/activities").send(input).expect(403);
    await http("ANALYST").get("/activities").expect(403);
    await http("ADMIN_STAFF").patch("/activities/a1/category").send({ category: "SERVICE", expectedRevision: 1 }).expect(403);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.operationalActivity.findMany).not.toHaveBeenCalled();
  });

  it("writes create and metadata audit in the same transaction; audit failure returns error", async () => {
    db.operationalActivity.create.mockResolvedValue(record);
    const response = await http().post("/activities").send(input).expect(201);
    expect(response.body.id).toBe("a1");
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.operationalActivity.create.mock.calls[0]?.[0].data).toMatchObject({ tenantId: "tenant-a", createdById: "actor" });
    expect(db.auditLog.create.mock.calls[0]?.[0].data.after).toEqual({ unitCode: "STORE", category: "SALES", revision: 1 });
    db.auditLog.create.mockRejectedValue(new Error("mock audit failure"));
    await http().post("/activities").send(input).expect(500);
  });

  it("scopes detail, correction, paging cursor and audit by tenant", async () => {
    db.operationalActivity.findFirst.mockResolvedValue(null);
    const api = http("OWNER", "tenant-b");
    await api.get("/activities/a1").expect(404);
    await api.patch("/activities/a1/category").send({ category: "SERVICE", expectedRevision: 1 }).expect(404);
    await api.get("/activities?cursor=a1").expect(400);
    await api.get("/activities/a1/audit").expect(404);
    expect(db.operationalActivity.findFirst.mock.calls.map(([query]) => query.where.tenantId)).toEqual(Array(4).fill("tenant-b"));
    expect(db.operationalActivity.updateMany).not.toHaveBeenCalled();
    expect(db.auditLog.findMany).not.toHaveBeenCalled();
  });

  it("uses tenant-bound filters and stable keyset paging", async () => {
    db.operationalActivity.findFirst.mockResolvedValue({ id: "b1", occurredAt: new Date(at) });
    db.operationalActivity.findMany.mockResolvedValue([record, { ...record, id: "a2" }]);
    const result = await http().get("/activities?cursor=b1&limit=1&unitCode=STORE").expect(200);
    expect(result.body.nextCursor).toBe("a1");
    expect(db.operationalActivity.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { tenantId: "tenant-a", unitCode: "STORE", OR: [{ occurredAt: { lt: new Date(at) } }, { occurredAt: new Date(at), id: { lt: "b1" } }] },
      take: 2,
    });
  });

  it("preserves revision on no-op and reports a late update conflict (409)", async () => {
    db.operationalActivity.findFirst.mockResolvedValue(record);
    const api = http();
    await api.patch("/activities/a1/category").send({ category: "SALES", expectedRevision: 1 }).expect(200);
    expect(db.operationalActivity.updateMany).not.toHaveBeenCalled();
    db.operationalActivity.updateMany.mockResolvedValue({ count: 0 });
    const response = await api.patch("/activities/a1/category").send({ category: "SERVICE", expectedRevision: 1 }).expect(409);
    expect(response.body.code).toBe("ACTIVITY_REVISION_CONFLICT");
    expect(db.auditLog.create).not.toHaveBeenCalled();
    expect(db.operationalActivity.updateMany.mock.calls[0]?.[0].where).toEqual({ tenantId: "tenant-a", id: "a1", revision: 1 });
    db.operationalActivity.updateMany.mockResolvedValue({ count: 1 });
    const updated = await api.patch("/activities/a1/category").send({ category: "SERVICE", expectedRevision: 1 }).expect(200);
    expect(updated.body).toMatchObject({ category: "SERVICE", revision: 2 });
    expect(db.auditLog.create.mock.calls[0]?.[0].data).toMatchObject({
      before: { category: "SALES", revision: 1 }, after: { category: "SERVICE", revision: 2 },
    });
  });

  it("reconciles independent category/day totals from one tenant-bound aggregate query", async () => {
    db.$queryRaw.mockResolvedValue([
      { day: "2026-11-17", category: "SALES", count: 1n },
      { day: "2026-11-18", category: "SERVICE", count: 2n },
      { day: "2026-11-18", category: "INVENTORY", count: 1n },
    ]);
    const query = { from: "2026-11-17T00:00:00+07:00", to: "2026-11-19T00:00:00+07:00", unitCode: "STORE" };
    const response = await http("ANALYST").get("/activities/aggregate").query(query).expect(200);
    expect(response.body).toMatchObject({
      total: 4, categories: { SALES: 1, SERVICE: 2, INVENTORY: 1, ADMINISTRATION: 0 },
      days: [{ day: "2026-11-17", count: 1 }, { day: "2026-11-18", count: 3 }],
    });
    const sql = db.$queryRaw.mock.calls[0]?.[0];
    expect(sql.values).toEqual(["tenant-a", new Date(query.from), new Date(query.to), "STORE"]);
    expect(sql.sql).toContain('"occurredAt" < ?');
    await http("VIEWER").get("/activities/aggregate").query(query).expect(403);
    await http("ANALYST").get("/activities/aggregate").query({ ...query, to: query.from }).expect(400);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
