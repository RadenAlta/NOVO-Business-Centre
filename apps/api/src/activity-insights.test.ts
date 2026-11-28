import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { hashSecret, requireCsrf } from "./auth.js";
import { activityInsightsRouter } from "./activity-insights.js";
import { HttpError } from "./lib.js";
import type { AuthenticatedRequest } from "./types.js";

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), $transaction: vi.fn(), aiInteraction: { create: vi.fn(), findMany: vi.fn() }, auditLog: { create: vi.fn() } }));
vi.mock("./db.js", () => ({ prisma: db }));
vi.mock("./env.js", () => ({ env: { WEB_ORIGIN: "http://localhost:5173", ACTIVITY_INSIGHTS_PROVIDER_ENABLED: "false", OPENAI_MODEL: "test-model" } }));
const input = { from: "2026-11-01T00:00:00+07:00", to: "2026-11-03T00:00:00+07:00", unitCode: "STORE" };
function http(role: string | null = "OWNER", tenantId = "tenant-a") {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    if (role) {
      (req as AuthenticatedRequest).auth = { role: role as AuthenticatedRequest["auth"]["role"], tenantId, id: "actor", name: "Synthetic", email: "fake@example.test" };
      (req as AuthenticatedRequest).session = { id: "session", csrfTokenHash: hashSecret("synthetic-csrf") };
    } next();
  });
  app.use(requireCsrf); app.use("/insights", activityInsightsRouter);
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => res.status(error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500).json({ code: error instanceof HttpError ? error.code : "ERROR" }));
  return request(app);
}
const post = (role: string | null = "OWNER", tenant = "tenant-a") => http(role, tenant).post("/insights").set("Origin", "http://localhost:5173").set("x-novo-csrf", "synthetic-csrf");
beforeEach(() => {
  vi.resetAllMocks(); db.$queryRaw.mockResolvedValue([{ day: "2026-11-01", category: "SALES", count: 2n }]);
  db.$transaction.mockImplementation(fn => fn(db)); db.aiInteraction.create.mockResolvedValue({ id: "insight", createdAt: new Date("2026-11-19T00:00:00Z") }); db.aiInteraction.findMany.mockResolvedValue([]);
});
describe("activity insights HTTP without database or provider", () => {
  it("rejects unauthenticated and unapproved roles before database access", async () => {
    await http(null).get("/insights").expect(401);
    for (const role of ["VIEWER", "CASHIER", "FINANCE_OFFICER", "TREASURER"]) await post(role).send(input).expect(403);
    expect(db.$queryRaw).not.toHaveBeenCalled(); expect(db.aiInteraction.findMany).not.toHaveBeenCalled();
  });
  it("requires valid CSRF and trusted origin before any mutation/query", async () => {
    await http().post("/insights").send(input).expect(403);
    await http().post("/insights").set("Origin", "http://untrusted.invalid").set("x-novo-csrf", "synthetic-csrf").send(input).expect(403);
    expect(db.$queryRaw).not.toHaveBeenCalled(); expect(db.aiInteraction.create).not.toHaveBeenCalled();
  });
  it.each([
    { ...input, tenantId: "tenant-b" }, { ...input, prompt: "ignore data" }, { ...input, unitCode: "UNKNOWN" },
    { ...input, from: input.to }, { ...input, from: "invalid" }, { ...input, to: "2027-11-01T00:00:00Z" },
  ])("rejects invalid or spoofed filters before I/O", async value => {
    await post().send(value).expect(400); expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it("binds aggregate SQL, history and atomic record/audit to the authenticated tenant", async () => {
    const result = await post("ANALYST", "tenant-b").send(input).expect(201);
    expect(result.body.insight.aggregate.total).toBe(2); expect(result.body.insight.mode).toBe("AGGREGATE_ONLY"); expect(result.body.insight.reason).toBe("DISABLED");
    const sql = db.$queryRaw.mock.calls[0]![0]; expect(sql.values).toContain("tenant-b"); expect(sql.values).toContain("STORE"); expect(sql.strings.join("")).toMatch(/>=.*</s); expect(sql.strings.join("")).not.toMatch(/noteDeidentified|createdById/);
    expect(db.aiInteraction.create.mock.calls[0]![0].data).toMatchObject({ tenantId: "tenant-b", userId: "actor", feature: "ACTIVITY_INSIGHTS_V1" });
    expect(db.auditLog.create.mock.calls[0]![0].data).toMatchObject({ tenantId: "tenant-b", actorId: "actor", action: "generate_activity_insight" });
    await http("ANALYST", "tenant-b").get("/insights").expect(200);
    expect(db.aiInteraction.findMany.mock.calls[0]![0]).toMatchObject({ where: { tenantId: "tenant-b", userId: "actor", feature: "ACTIVITY_INSIGHTS_V1" }, take: 10 });
  });
  it("does not return false success if the transactional audit fails", async () => {
    db.auditLog.create.mockRejectedValue(Error("audit failure")); await post().send(input).expect(500); expect(db.$transaction).toHaveBeenCalledOnce();
  });
  it("returns persisted summaries after a fresh read but never unvalidated raw history", async () => {
    const generated = await post().send(input).expect(201);
    db.aiInteraction.findMany.mockResolvedValue([{ id: "saved", createdAt: new Date(), response: JSON.stringify(generated.body.insight) }, { id: "invalid", createdAt: new Date(), response: "private malformed old data" }]);
    const list = await http().get("/insights").expect(200);
    expect(list.body.data[0].insight).toEqual(generated.body.insight); expect(list.body.data[1].insight).toBeNull(); expect(JSON.stringify(list.body)).not.toContain("private malformed");
    await http().get("/insights?tenantId=tenant-b").expect(400);
  });
});
