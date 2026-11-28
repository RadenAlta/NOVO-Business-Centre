import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { readFileSync } from "node:fs";
import { cateringRouter } from "./catering.js";
import { hashSecret, requireCsrf } from "./auth.js";
import { HttpError } from "./lib.js";
import type { AuthenticatedRequest } from "./types.js";
import { canUseCatering } from "@novo/contracts/catering";

const db = vi.hoisted(() => {
  const model = () => ({ create: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), update: vi.fn(), upsert: vi.fn() });
  return { cateringVendor: model(), cateringPackage: model(), cateringPeriod: model(), cateringParticipant: model(), cateringFeeInvoice: model(), cateringFeePayment: model(), masterDataRecord: model(), auditLog: { create: vi.fn() }, $transaction: vi.fn(), $queryRaw: vi.fn() };
});
vi.mock("./db.js", () => ({ prisma: db }));
vi.mock("./env.js", () => ({ env: { WEB_ORIGIN: "http://localhost:5173" } }));
const ids = { vendor: "c000000000000000000000001", package: "c000000000000000000000002", period: "c000000000000000000000003", identity: "c000000000000000000000004", invoice: "c000000000000000000000005", payment: "c000000000000000000000006", participant: "c000000000000000000000007" };
const vendor = { id: ids.vendor, tenantId: "tenant-a", code: "SYN", name: "Synthetic Vendor", active: true };
const pack = { id: ids.package, tenantId: "tenant-a", vendorId: ids.vendor, name: "Synthetic Lunch", kind: "LUNCH", servicePrice: new Prisma.Decimal(25000), feeBps: 1000, active: true, vendor };
const period = { id: ids.period, tenantId: "tenant-a", packageId: ids.package, title: "Synthetic period", startsAt: new Date("2026-11-01T00:00:00+07:00"), endsAt: new Date("2026-12-01T00:00:00+07:00"), servicePrice: pack.servicePrice, feeBps: 1000, status: "OPEN", package: pack };
const invoice = { id: ids.invoice, tenantId: "tenant-a", periodId: ids.period, invoiceNo: "SYN-FEE", vendorName: vendor.name, packageName: pack.name, participantCount: 4, servicePrice: pack.servicePrice, feeBps: 1000, serviceValue: new Prisma.Decimal(100000), feeAmount: new Prisma.Decimal(10000), status: "ISSUED", payments: [] };
const payment = { id: ids.payment, invoiceId: ids.invoice, amount: new Prisma.Decimal(3000), method: "TRANSFER", reference: "synthetic-ref-001" };
function http(role: string | null = "OWNER", tenantId = "tenant-a") {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { if (role) { (req as AuthenticatedRequest).auth = { id: "actor", tenantId, role: role as AuthenticatedRequest["auth"]["role"], name: "Synthetic Actor", email: "fake@example.test" }; (req as AuthenticatedRequest).session = { id: "session", csrfTokenHash: hashSecret("synthetic-csrf") }; } next(); });
  app.use(requireCsrf); app.use("/catering", cateringRouter);
  app.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => { res.status(e instanceof HttpError ? e.status : e instanceof ZodError ? 400 : 500).json({ code: e instanceof HttpError ? e.code : "ERROR" }); });
  return request(app);
}
const post = (path: string, role = "OWNER", tenant = "tenant-a") => http(role, tenant).post("/catering" + path).set("Origin", "http://localhost:5173").set("x-novo-csrf", "synthetic-csrf");
beforeEach(() => {
  vi.resetAllMocks(); db.$transaction.mockImplementation(fn => fn(db));
  db.cateringVendor.findFirst.mockResolvedValue(vendor); db.cateringVendor.create.mockResolvedValue(vendor); db.cateringVendor.findMany.mockResolvedValue([vendor]); db.cateringVendor.count.mockResolvedValue(1);
  db.cateringPackage.findFirst.mockResolvedValue(pack); db.cateringPackage.create.mockResolvedValue(pack); db.cateringPackage.findMany.mockResolvedValue([pack]); db.cateringPackage.count.mockResolvedValue(1);
  db.cateringPeriod.findFirst.mockResolvedValue(period); db.cateringPeriod.create.mockResolvedValue(period); db.cateringPeriod.findMany.mockResolvedValue([{ ...period, invoice }]); db.cateringPeriod.count.mockResolvedValue(1);
  db.masterDataRecord.findFirst.mockResolvedValue({ id: ids.identity, active: true, type: "STUDENT" }); db.masterDataRecord.findMany.mockResolvedValue([]); db.masterDataRecord.count.mockResolvedValue(0);
  db.cateringParticipant.count.mockImplementation(({ where }) => Promise.resolve(where.identity ? 0 : 4)); db.cateringParticipant.findMany.mockResolvedValue([]); db.cateringParticipant.upsert.mockResolvedValue({ id: ids.participant, identityId: ids.identity, active: true });
  db.cateringFeeInvoice.create.mockResolvedValue(invoice); db.cateringFeeInvoice.findFirst.mockResolvedValue(invoice); db.cateringFeePayment.create.mockResolvedValue(payment);
  db.$queryRaw.mockResolvedValue([{ invoiceCount: 1n, serviceValue: new Prisma.Decimal(100000), feeBilled: new Prisma.Decimal(10000), feeReceived: new Prisma.Decimal(3000) }]);
});
describe("FR-009 HTTP with mocked DB, real CSRF/origin checks", () => {
  it("requires authentication, CSRF and trusted Origin before I/O", async () => {
    await http(null).get("/catering/vendors").expect(401);
    await http().post("/catering/vendors").send({ code: "SYN", name: "Synthetic" }).expect(403);
    await http().post("/catering/vendors").set("Origin", "http://untrusted.invalid").set("x-novo-csrf", "synthetic-csrf").send({ code: "SYN", name: "Synthetic" }).expect(403);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it("keeps operations, finance and read-only permissions separate without changing delegation globally", async () => {
    expect(canUseCatering("CATERING_MANAGER", "manage")).toBe(true); expect(canUseCatering("CATERING_MANAGER", "finance")).toBe(false);
    expect(canUseCatering("FINANCE_OFFICER", "read")).toBe(true); expect(canUseCatering("FINANCE_OFFICER", "finance")).toBe(false); expect(canUseCatering("TREASURER", "finance")).toBe(true);
    await http("VIEWER").get("/catering/vendors").expect(403);
    for (const role of ["AUDITOR", "CATERING_MANAGER", "FINANCE_OFFICER", "CHAIRMAN", "ADMIN_STAFF"]) await post(`/periods/${ids.period}/invoice`, role).send({}).expect(403);
    expect(db.cateringFeeInvoice.create).not.toHaveBeenCalled(); expect(db.auditLog.create).not.toHaveBeenCalled();
  });
  it("creates vendor and package in serializable audited transactions; projects whole-Rupiah numbers", async () => {
    await post("/vendors").send({ code: "SYN", name: "Synthetic Vendor" }).expect(201);
    const response = await post("/packages").send({ vendorId: ids.vendor, name: "Synthetic Lunch", kind: "LUNCH", servicePrice: 25000, feeBps: 1000 }).expect(201);
    expect(response.body.servicePrice).toBe(25000); expect(db.$transaction.mock.calls[0]![1]).toEqual({ isolationLevel: "Serializable" }); expect(db.auditLog.create).toHaveBeenCalledTimes(2);
  });
  it("returns the vendor/package/period graph consumed by the frontend, with numeric money", async () => {
    await http().get("/catering/vendors?pageSize=100&q=Synthetic").expect(200);
    const packages = await http().get("/catering/packages?pageSize=100").expect(200);
    expect(packages.body.data[0].vendor.name).toBe(vendor.name); expect(packages.body.data[0].servicePrice).toBe(25000);
    const periods = await http().get("/catering/periods").expect(200);
    expect(periods.body.data[0].package.vendor.name).toBe(vendor.name); expect(periods.body.data[0].invoice.feeAmount).toBe(10000);
    expect(db.cateringPeriod.findMany.mock.calls[0]![0].where.tenantId).toBe("tenant-a");
    await http().get("/catering/periods?tenantId=tenant-b").expect(400);
  });
  it("bounds and tenant-scopes identity and roster queries used by the enrollment UI", async () => {
    await http("CATERING_MANAGER", "tenant-b").get("/catering/identities?q=synthetic&pageSize=100").expect(200);
    expect(db.masterDataRecord.findMany.mock.calls[0]![0]).toMatchObject({ where: { tenantId: "tenant-b", active: true }, take: 100 });
    expect(db.masterDataRecord.findMany.mock.calls[0]![0].select).not.toHaveProperty("email");
    await http("AUDITOR").get("/catering/identities").expect(403);
    await http().get(`/catering/periods/${ids.period}/participants?pageSize=101`).expect(400);
    await http().get(`/catering/periods/${ids.period}/participants`).expect(200);
    expect(db.cateringParticipant.findMany.mock.calls[0]![0].where).toMatchObject({ tenantId: "tenant-a", periodId: ids.period });
  });
  it.each([
    ["/vendors", { code: "SYN", name: "Synthetic", tenantId: "foreign" }],
    ["/packages", { vendorId: ids.vendor, name: "Synthetic", kind: "LUNCH", servicePrice: 1.5, feeBps: 1000 }],
    ["/packages", { vendorId: ids.vendor, name: "Synthetic", kind: "LUNCH", servicePrice: 100, feeBps: 10001 }],
    ["/periods", { title: "Synthetic", packageId: ids.package, startsAt: "2026-12-01T00:00:00+07:00", endsAt: "2026-11-01T00:00:00+07:00" }],
  ])("rejects spoofed/invalid payload %s before mutation", async (path, body) => { await post(path).send(body).expect(400); expect(db.$transaction).not.toHaveBeenCalled(); });
  it("rejects a foreign or inactive vendor/package and never copies another tenant's terms", async () => {
    db.cateringVendor.findFirst.mockResolvedValue(null);
    await post("/packages", "OWNER", "tenant-b").send({ vendorId: ids.vendor, name: "Synthetic Lunch", kind: "LUNCH", servicePrice: 25000, feeBps: 1000 }).expect(404);
    expect(db.cateringVendor.findFirst.mock.calls[0]![0].where).toEqual({ id: ids.vendor, tenantId: "tenant-b", active: true }); expect(db.cateringPackage.create).not.toHaveBeenCalled();
    db.cateringPackage.findFirst.mockResolvedValue(null); await post("/periods").send({ title: "Synthetic", packageId: ids.package, startsAt: "2026-11-01T00:00:00Z", endsAt: "2026-12-01T00:00:00Z" }).expect(404);
  });
  it("snapshots service price and sharing on period creation", async () => {
    const r = await post("/periods").send({ title: "Synthetic", packageId: ids.package, startsAt: "2026-11-01T00:00:00+07:00", endsAt: "2026-12-01T00:00:00+07:00" }).expect(201);
    expect(r.body.servicePrice).toBe(25000); expect(db.cateringPeriod.create.mock.calls[0]![0].data).toMatchObject({ tenantId: "tenant-a", feeBps: 1000, servicePrice: pack.servicePrice });
  });
  it("enrolls a same-tenant active student without cooperative membership, audit-atomically", async () => {
    await post(`/periods/${ids.period}/participants`, "CATERING_MANAGER").send({ identityId: ids.identity }).expect(200);
    expect(db.masterDataRecord.findFirst.mock.calls[0]![0].where).toEqual({ id: ids.identity, tenantId: "tenant-a", active: true }); expect(db.cateringParticipant.upsert.mock.calls[0]![0].create).toMatchObject({ tenantId: "tenant-a", periodId: ids.period, identityId: ids.identity }); expect(db.cateringPeriod.update).toHaveBeenCalled();
  });
  it("rejects foreign/inactive identities and freezes enrollment after invoice", async () => {
    db.masterDataRecord.findFirst.mockResolvedValue(null); await post(`/periods/${ids.period}/participants`).send({ identityId: ids.identity }).expect(404); expect(db.cateringParticipant.upsert).not.toHaveBeenCalled();
    db.cateringPeriod.findFirst.mockResolvedValue({ ...period, status: "INVOICED" }); await post(`/periods/${ids.period}/participants`).send({ identityId: ids.identity, active: false }).expect(409); expect(db.auditLog.create).not.toHaveBeenCalled();
  });
  it("fails closed on a concurrent duplicate enrollment without a generic server failure", async () => {
    db.cateringParticipant.upsert.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("synthetic", { code: "P2002", clientVersion: "test" }));
    const r = await post(`/periods/${ids.period}/participants`).send({ identityId: ids.identity }).expect(409);
    expect(r.body.error.code).toBe("CATERING_UNIQUE_CONFLICT"); expect(db.auditLog.create).not.toHaveBeenCalled();
  });
  it("returns an existing period invoice after a concurrent unique-key winner", async () => {
    db.cateringFeeInvoice.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(invoice);
    db.cateringFeeInvoice.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("synthetic", { code: "P2002", clientVersion: "test" }));
    const r = await post(`/periods/${ids.period}/invoice`).send({}).expect(200); expect(r.body.idempotentReplay).toBe(true); expect(db.auditLog.create).not.toHaveBeenCalled();
  });
  it("issues exactly one invoice with immutable participant/fee snapshots and period transition", async () => {
    db.cateringFeeInvoice.findFirst.mockResolvedValue(null); const r = await post(`/periods/${ids.period}/invoice`).send({}).expect(201);
    expect(r.body.feeAmount).toBe(10000); expect(r.body.serviceValue).toBe(100000);
    expect(db.cateringFeeInvoice.create.mock.calls[0]![0].data).toMatchObject({ tenantId: "tenant-a", createdById: "actor", participantCount: 4, serviceValue: 100000, feeAmount: 10000, vendorName: vendor.name }); expect(db.cateringPeriod.update.mock.calls[0]![0].data.status).toBe("INVOICED");
  });
  it("replays an existing invoice without extra financial writes or audit", async () => {
    const r = await post(`/periods/${ids.period}/invoice`).send({}).expect(200); expect(r.body.idempotentReplay).toBe(true); expect(db.$transaction).not.toHaveBeenCalled(); expect(db.auditLog.create).not.toHaveBeenCalled();
  });
  it("allows explicitly configured zero sharing without inventing a cash receipt", async () => {
    db.cateringFeeInvoice.findFirst.mockResolvedValue(null); db.cateringPeriod.findFirst.mockResolvedValue({ ...period, feeBps: 0 });
    db.cateringFeeInvoice.create.mockImplementation(({ data }) => Promise.resolve({ ...data, id: ids.invoice, payments: [] }));
    const r = await post(`/periods/${ids.period}/invoice`).send({}).expect(201);
    expect(r.body.feeAmount).toBe(0); expect(r.body.status).toBe("PAID"); expect(db.cateringFeePayment.create).not.toHaveBeenCalled();
  });
  it("rejects no participants, inactive identities and fractional fee before invoice creation", async () => {
    db.cateringFeeInvoice.findFirst.mockResolvedValue(null); db.cateringParticipant.count.mockResolvedValue(0);
    await post(`/periods/${ids.period}/invoice`).send({}).expect(409);
    db.cateringParticipant.count.mockResolvedValue(1); await post(`/periods/${ids.period}/invoice`).send({}).expect(409);
    db.cateringParticipant.count.mockImplementation(({ where }) => Promise.resolve(where.identity ? 0 : 1)); db.cateringPeriod.findFirst.mockResolvedValue({ ...period, servicePrice: new Prisma.Decimal(101), feeBps: 500 });
    await post(`/periods/${ids.period}/invoice`).send({}).expect(422); expect(db.cateringFeeInvoice.create).not.toHaveBeenCalled();
  });
  it("records partial fee payment and marks PAID only at the exact outstanding balance", async () => {
    const r = await post(`/invoices/${ids.invoice}/payments`, "TREASURER").send({ amount: 3000, method: "TRANSFER", reference: payment.reference }).expect(201);
    expect(r.body.payment.amount).toBe(3000); expect(db.cateringFeeInvoice.update.mock.calls[0]![0].data.status).toBe("ISSUED");
    db.cateringFeeInvoice.findFirst.mockResolvedValue({ ...invoice, payments: [{ ...payment, amount: new Prisma.Decimal(7000) }] });
    await post(`/invoices/${ids.invoice}/payments`).send({ amount: 3000, method: "TRANSFER", reference: "synthetic-ref-002" }).expect(201); expect(db.cateringFeeInvoice.update.mock.calls[1]![0].data.status).toBe("PAID");
  });
  it("replays identical payment references and rejects mismatched reuse/overpayment without writes", async () => {
    db.cateringFeePayment.findUnique.mockResolvedValue(payment);
    await post(`/invoices/${ids.invoice}/payments`).send({ amount: 3000, method: "TRANSFER", reference: payment.reference }).expect(200);
    await post(`/invoices/${ids.invoice}/payments`).send({ amount: 4000, method: "TRANSFER", reference: payment.reference }).expect(409);
    db.cateringFeePayment.findUnique.mockResolvedValue(null); await post(`/invoices/${ids.invoice}/payments`).send({ amount: 10001, method: "CASH", reference: "synthetic-overpay" }).expect(409); expect(db.cateringFeePayment.create).not.toHaveBeenCalled(); expect(db.auditLog.create).not.toHaveBeenCalled();
  });
  it("rejects foreign period/invoice before modifying participants or payments", async () => {
    db.cateringPeriod.findFirst.mockResolvedValue(null); await post(`/periods/${ids.period}/participants`, "OWNER", "tenant-b").send({ identityId: ids.identity }).expect(404);
    db.cateringFeeInvoice.findFirst.mockResolvedValue(null); await post(`/invoices/${ids.invoice}/payments`, "OWNER", "tenant-b").send({ amount: 1, method: "CASH", reference: "synthetic-cross" }).expect(404);
    expect(db.cateringFeeInvoice.findFirst.mock.calls[0]![0].where).toEqual({ id: ids.invoice, tenantId: "tenant-b" }); expect(db.cateringFeePayment.create).not.toHaveBeenCalled();
  });
  it("retries serialization conflicts rather than weakening transaction isolation", async () => {
    db.$transaction.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("synthetic", { code: "P2034", clientVersion: "test" }));
    await post("/vendors").send({ code: "SYN", name: "Synthetic Vendor" }).expect(201); expect(db.$transaction).toHaveBeenCalledTimes(2); expect(db.auditLog.create).toHaveBeenCalledOnce();
  });
  it("never reports success when transactional audit fails; staged mock changes roll back", async () => {
    const committed: unknown[] = []; const create = vi.fn(async () => vendor); db.auditLog.create.mockRejectedValue(Error("synthetic audit failure"));
    db.$transaction.mockImplementation(async fn => { const staged: unknown[] = []; const tx = { ...db, cateringVendor: { ...db.cateringVendor, create: async (args: unknown) => { staged.push(args); return create(); } } }; const result = await fn(tx); committed.push(...staged); return result; });
    await post("/vendors").send({ code: "SYN", name: "Synthetic Vendor" }).expect(500); expect(committed).toEqual([]); expect(create).toHaveBeenCalledOnce(); expect(db.cateringVendor.create).not.toHaveBeenCalled();
  });
  it("reconciles only fee invoices/payments and applies tenant predicates on both SQL sides", async () => {
    const r = await http("AUDITOR", "tenant-b").get("/catering/report").expect(200);
    expect(r.body).toEqual({ invoiceCount: 1, serviceValue: 100000, feeBilled: 10000, feeReceived: 3000, feeOutstanding: 7000 });
    const sql = db.$queryRaw.mock.calls[0]![0]; expect(sql.values).toEqual(["tenant-b", "tenant-b"]); expect(sql.strings.join("")).not.toContain('"CateringOrder"');
    db.$queryRaw.mockResolvedValue([{ invoiceCount: 1n, serviceValue: 100000, feeBilled: 10000, feeReceived: 10001 }]); await http().get("/catering/report").expect(409);
  });
  it("returns honest unavailable state if the new schema is not deployed", async () => {
    db.cateringVendor.findMany.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("synthetic", { code: "P2021", clientVersion: "test" }));
    const r = await http().get("/catering/vendors").expect(503); expect(r.body.error.code).toBe("CATERING_NOT_READY");
  });
  it("keeps migration additive, tenant-composite and arithmetic constrained without executing SQL", () => {
    const sql = readFileSync(new URL("../prisma/migrations/202611200013_catering_vendor_fees/migration.sql", import.meta.url), "utf8");
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(6); expect(sql).not.toMatch(/\bDROP\b|\bTRUNCATE\b|DELETE FROM|INSERT INTO/); expect(sql).toContain('REFERENCES "MasterDataRecord"("tenantId", "id")'); expect(sql).toContain('"feeAmount" * 10000 = "serviceValue" * "feeBps"'); expect(sql.trim().startsWith("BEGIN;")).toBe(true); expect(sql.trim().endsWith("COMMIT;")).toBe(true);
  });
});
