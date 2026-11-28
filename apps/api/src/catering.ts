import { Prisma } from "@prisma/client";
import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { canUseCatering } from "@novo/contracts/catering";
import { prisma } from "./db.js";
import { asyncRoute, HttpError, makeReference } from "./lib.js";
import type { AuthContext, AuthenticatedRequest } from "./types.js";
import { id } from "./validation.js";
import { withSerializableTransactionRetry } from "./store-transaction.js";
import { calculateCateringFee, cateringOutstanding, CATERING_MONEY_MAX, wholeRupiah } from "./catering-money.js";

const text = z.string().trim().min(2).max(160), rupiah = z.number().int().min(1).max(CATERING_MONEY_MAX), feeBps = z.number().int().min(0).max(10000);
const timestamp = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const query = z.strictObject({ page: z.coerce.number().int().min(1).max(10000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25), q: z.string().trim().max(80).optional() });
const periodSelect = { package: { include: { vendor: true } }, invoice: { include: { payments: { orderBy: { createdAt: "asc" as const } } } } };
function json(value: unknown): unknown {
  if (value instanceof Prisma.Decimal) return Number(wholeRupiah(value));
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(json);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, json(item)]));
  return value;
}
function actor(request: Request, action: Parameters<typeof canUseCatering>[1]): AuthContext {
  const a = (request as AuthenticatedRequest).auth;
  if (!a) throw new HttpError(401, "UNAUTHENTICATED", "Silakan masuk terlebih dahulu.");
  if (!canUseCatering(a.role, action)) throw new HttpError(403, "FORBIDDEN", "Peran Anda tidak diizinkan melakukan tindakan Catering ini.");
  return a;
}
const absent = () => new HttpError(404, "NOT_FOUND", "Data Catering tidak ditemukan pada workspace ini.");
const frozen = () => new HttpError(409, "CATERING_PERIOD_INVOICED", "Periode telah diinvoiskan. Peserta dan persyaratan historis tidak dapat diubah.");
async function serial<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return withSerializableTransactionRetry(() => prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }), { code: "CATERING_CONCURRENT_CONFLICT", message: "Data Catering berubah bersamaan. Muat ulang lalu coba lagi." });
}
async function audit(tx: Prisma.TransactionClient, a: AuthContext, action: string, entityType: string, entityId: string, after: Prisma.InputJsonValue) {
  await tx.auditLog.create({ data: { tenantId: a.tenantId, actorId: a.id, action, entityType, entityId, after } });
}
const uniqueConflict = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
export const cateringRouter = Router();

cateringRouter.get("/vendors", asyncRoute(async (req, res) => {
  const a = actor(req, "read"), { page, pageSize, q } = query.parse(req.query);
  const where = { tenantId: a.tenantId, ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { code: { contains: q, mode: "insensitive" as const } }] } : {}) };
  const [data, total] = await Promise.all([prisma.cateringVendor.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * pageSize, take: pageSize }), prisma.cateringVendor.count({ where })]);
  res.json({ data, total, page, pageSize });
}));
cateringRouter.post("/vendors", asyncRoute(async (req, res) => {
  const a = actor(req, "manage"), input = z.strictObject({ code: z.string().trim().regex(/^[A-Z0-9_-]{2,40}$/), name: text }).parse(req.body);
  try {
    const record = await serial(async tx => { const v = await tx.cateringVendor.create({ data: { tenantId: a.tenantId, ...input } }); await audit(tx, a, "create", "CateringVendor", v.id, { code: v.code, name: v.name }); return v; }); res.status(201).json(record);
  } catch (e) { if (uniqueConflict(e)) throw new HttpError(409, "CATERING_VENDOR_CODE_EXISTS", "Kode vendor sudah digunakan pada workspace ini."); throw e; }
}));
cateringRouter.patch("/vendors/:id/active", asyncRoute(async (req, res) => {
  const a = actor(req, "manage"), key = id.parse(req.params.id), input = z.strictObject({ active: z.boolean() }).parse(req.body);
  const result = await serial(async tx => { const v = await tx.cateringVendor.findFirst({ where: { id: key, tenantId: a.tenantId } }); if (!v) throw absent(); if (v.active === input.active) return v;
    const updated = await tx.cateringVendor.update({ where: { tenantId_id: { tenantId: a.tenantId, id: key } }, data: input }); await audit(tx, a, "change_active", "CateringVendor", key, input); return updated; }); res.json(result);
}));
cateringRouter.get("/packages", asyncRoute(async (req, res) => {
  const a = actor(req, "read"), { vendorId, page, pageSize, q } = query.extend({ vendorId: id.optional() }).parse(req.query);
  const where = { tenantId: a.tenantId, vendorId, ...(q ? { name: { contains: q, mode: "insensitive" as const } } : {}) };
  const [data, total] = await Promise.all([prisma.cateringPackage.findMany({ where, include: { vendor: true }, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * pageSize, take: pageSize }), prisma.cateringPackage.count({ where })]); res.json({ data: json(data), total, page, pageSize });
}));
cateringRouter.post("/packages", asyncRoute(async (req, res) => {
  const a = actor(req, "finance"), input = z.strictObject({ vendorId: id, name: text, kind: z.enum(["LUNCH", "SNACK"]), servicePrice: rupiah, feeBps }).parse(req.body);
  const result = await serial(async tx => { if (!await tx.cateringVendor.findFirst({ where: { id: input.vendorId, tenantId: a.tenantId, active: true } })) throw absent();
    const p = await tx.cateringPackage.create({ data: { tenantId: a.tenantId, ...input } }); await audit(tx, a, "create", "CateringPackage", p.id, input); return p; }); res.status(201).json(json(result));
}));
cateringRouter.patch("/packages/:id/active", asyncRoute(async (req, res) => {
  const a = actor(req, "finance"), key = id.parse(req.params.id), input = z.strictObject({ active: z.boolean() }).parse(req.body);
  const result = await serial(async tx => { const p = await tx.cateringPackage.findFirst({ where: { id: key, tenantId: a.tenantId } }); if (!p) throw absent(); if (p.active === input.active) return p;
    const updated = await tx.cateringPackage.update({ where: { tenantId_id: { tenantId: a.tenantId, id: key } }, data: input }); await audit(tx, a, "change_active", "CateringPackage", key, input); return updated; }); res.json(json(result));
}));
cateringRouter.get("/periods", asyncRoute(async (req, res) => {
  const a = actor(req, "read"), { page, pageSize, q } = query.parse(req.query), where = { tenantId: a.tenantId, ...(q ? { title: { contains: q, mode: "insensitive" as const } } : {}) };
  const [data, total] = await Promise.all([prisma.cateringPeriod.findMany({ where, include: periodSelect, orderBy: [{ startsAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize }), prisma.cateringPeriod.count({ where })]); res.json({ data: json(data), total, page, pageSize });
}));
cateringRouter.post("/periods", asyncRoute(async (req, res) => {
  const a = actor(req, "manage"), input = z.strictObject({ packageId: id, title: text, startsAt: timestamp, endsAt: timestamp }).parse(req.body);
  if (input.startsAt >= input.endsAt) throw new HttpError(400, "INVALID_CATERING_PERIOD", "Tanggal awal harus mendahului tanggal akhir eksklusif.");
  const record = await serial(async tx => { const p = await tx.cateringPackage.findFirst({ where: { id: input.packageId, tenantId: a.tenantId, active: true, vendor: { active: true } } }); if (!p) throw absent();
    const period = await tx.cateringPeriod.create({ data: { tenantId: a.tenantId, ...input, servicePrice: p.servicePrice, feeBps: p.feeBps } });
    await audit(tx, a, "create", "CateringPeriod", period.id, { packageId: p.id, startsAt: input.startsAt.toISOString(), endsAt: input.endsAt.toISOString(), servicePrice: p.servicePrice.toString(), feeBps: p.feeBps }); return period; }); res.status(201).json(json(record));
}));
cateringRouter.get("/identities", asyncRoute(async (req, res) => {
  const a = actor(req, "manage"), { page, pageSize, q } = query.parse(req.query);
  const where = { tenantId: a.tenantId, active: true, ...(q ? { OR: [{ fullName: { contains: q, mode: "insensitive" as const } }, { identifier: { contains: q, mode: "insensitive" as const } }] } : {}) };
  const [data, total] = await Promise.all([prisma.masterDataRecord.findMany({ where, select: { id: true, fullName: true, identifier: true, type: true }, orderBy: [{ fullName: "asc" }, { id: "asc" }], skip: (page - 1) * pageSize, take: pageSize }), prisma.masterDataRecord.count({ where })]); res.json({ data, total, page, pageSize });
}));
cateringRouter.get("/periods/:id/participants", asyncRoute(async (req, res) => {
  const a = actor(req, "read"), periodId = id.parse(req.params.id), { page, pageSize, q } = query.parse(req.query);
  if (!await prisma.cateringPeriod.findFirst({ where: { id: periodId, tenantId: a.tenantId }, select: { id: true } })) throw absent();
  const where = { tenantId: a.tenantId, periodId, ...(q ? { identity: { fullName: { contains: q, mode: "insensitive" as const } } } : {}) };
  const [data, total] = await Promise.all([prisma.cateringParticipant.findMany({ where, include: { identity: { select: { id: true, fullName: true, identifier: true, type: true, active: true } } }, orderBy: { id: "asc" }, skip: (page - 1) * pageSize, take: pageSize }), prisma.cateringParticipant.count({ where })]); res.json({ data, total, page, pageSize });
}));
cateringRouter.post("/periods/:id/participants", asyncRoute(async (req, res) => {
  const a = actor(req, "manage"), periodId = id.parse(req.params.id), input = z.strictObject({ identityId: id, active: z.boolean().default(true) }).parse(req.body);
  const record = await serial(async tx => { const p = await tx.cateringPeriod.findFirst({ where: { id: periodId, tenantId: a.tenantId } }); if (!p) throw absent(); if (p.status !== "OPEN") throw frozen();
    const key = { tenantId: a.tenantId, periodId, identityId: input.identityId }, existing = await tx.cateringParticipant.findUnique({ where: { tenantId_periodId_identityId: key } });
    if (input.active && !await tx.masterDataRecord.findFirst({ where: { id: input.identityId, tenantId: a.tenantId, active: true } })) throw absent();
    if (!existing && !input.active) throw absent(); if (existing?.active === input.active) return existing;
    const row = await tx.cateringParticipant.upsert({ where: { tenantId_periodId_identityId: key }, create: { ...key, active: input.active }, update: { active: input.active } });
    await tx.cateringPeriod.update({ where: { tenantId_id: { tenantId: a.tenantId, id: periodId } }, data: { status: "OPEN" } });
    await audit(tx, a, "change_participation", "CateringParticipant", row.id, { periodId, identityId: input.identityId, active: input.active }); return row; }); res.json(record);
}));
cateringRouter.post("/periods/:id/invoice", asyncRoute(async (req, res) => {
  const a = actor(req, "finance"), periodId = id.parse(req.params.id); z.strictObject({}).parse(req.body);
  const existing = await prisma.cateringFeeInvoice.findFirst({ where: { tenantId: a.tenantId, periodId }, include: { payments: true } });
  if (existing) { res.json({ ...(json(existing) as object), idempotentReplay: true }); return; }
  try {
    const record = await serial(async tx => { const period = await tx.cateringPeriod.findFirst({ where: { id: periodId, tenantId: a.tenantId }, include: { package: { include: { vendor: true } } } }); if (!period) throw absent(); if (period.status !== "OPEN") throw frozen();
      const where = { tenantId: a.tenantId, periodId, active: true };
      const count = await tx.cateringParticipant.count({ where });
      if (!count) throw new HttpError(409, "CATERING_NO_PARTICIPANTS", "Tambahkan peserta aktif sebelum membuat invoice fee.");
      if (await tx.cateringParticipant.count({ where: { ...where, identity: { active: false } } })) throw new HttpError(409, "CATERING_INACTIVE_IDENTITY", "Ada identitas peserta nonaktif. Tinjau daftar peserta sebelum membuat invoice.");
      const amounts = calculateCateringFee(count, period.servicePrice, period.feeBps);
      const invoice = await tx.cateringFeeInvoice.create({ data: { tenantId: a.tenantId, periodId, createdById: a.id, invoiceNo: makeReference("CATFEE"), vendorName: period.package.vendor.name, packageName: period.package.name, participantCount: count, servicePrice: period.servicePrice, feeBps: period.feeBps, ...amounts, status: amounts.feeAmount === 0 ? "PAID" : "ISSUED" }, include: { payments: true } });
      await tx.cateringPeriod.update({ where: { tenantId_id: { tenantId: a.tenantId, id: periodId } }, data: { status: "INVOICED" } });
      await audit(tx, a, "issue_fee_invoice", "CateringFeeInvoice", invoice.id, { periodId, participantCount: count, ...amounts }); return invoice; }); res.status(201).json(json(record));
  } catch (e) { if (uniqueConflict(e)) { const winner = await prisma.cateringFeeInvoice.findFirst({ where: { tenantId: a.tenantId, periodId }, include: { payments: true } }); if (winner) { res.json({ ...(json(winner) as object), idempotentReplay: true }); return; } } throw e; }
}));
const paymentInput = z.strictObject({ amount: rupiah, method: z.enum(["CASH", "TRANSFER", "QRIS"]), reference: z.string().trim().min(6).max(80).regex(/^[A-Za-z0-9_-]+$/) });
cateringRouter.post("/invoices/:id/payments", asyncRoute(async (req, res) => {
  const a = actor(req, "finance"), invoiceId = id.parse(req.params.id), input = paymentInput.parse(req.body);
  function replay(row: { invoiceId: string; amount: Prisma.Decimal; method: string }) { if (row.invoiceId !== invoiceId || wholeRupiah(row.amount) !== BigInt(input.amount) || row.method !== input.method) throw new HttpError(409, "CATERING_REFERENCE_REUSED", "Referensi sudah digunakan untuk pembayaran berbeda."); }
  try {
    const result = await serial(async tx => { const invoice = await tx.cateringFeeInvoice.findFirst({ where: { id: invoiceId, tenantId: a.tenantId }, include: { payments: true } }); if (!invoice) throw absent();
      const duplicate = await tx.cateringFeePayment.findUnique({ where: { tenantId_reference: { tenantId: a.tenantId, reference: input.reference } } }); if (duplicate) { replay(duplicate); return { payment: duplicate, idempotentReplay: true }; }
      const balance = cateringOutstanding(invoice.feeAmount, invoice.payments);
      if ((invoice.status === "PAID") !== (balance.outstanding === 0)) throw new HttpError(409, "CATERING_RECONCILIATION_MISMATCH", "Status invoice tidak sesuai riwayat pembayaran. Minta rekonsiliasi sebelum melanjutkan.");
      if (input.amount > balance.outstanding) throw new HttpError(409, "CATERING_OVERPAYMENT", "Pembayaran melebihi sisa fee vendor.");
      const payment = await tx.cateringFeePayment.create({ data: { tenantId: a.tenantId, invoiceId, recordedById: a.id, ...input } });
      await tx.cateringFeeInvoice.update({ where: { tenantId_id: { tenantId: a.tenantId, id: invoiceId } }, data: { status: input.amount === balance.outstanding ? "PAID" : "ISSUED" } });
      await audit(tx, a, "record_fee_payment", "CateringFeePayment", payment.id, { invoiceId, amount: input.amount, method: input.method, reference: input.reference }); return { payment, idempotentReplay: false }; }); res.status(result.idempotentReplay ? 200 : 201).json(json(result));
  } catch (e) { if (uniqueConflict(e)) { const winner = await prisma.cateringFeePayment.findUnique({ where: { tenantId_reference: { tenantId: a.tenantId, reference: input.reference } } }); if (winner) { replay(winner); res.json({ payment: json(winner), idempotentReplay: true }); return; } } throw e; }
}));
cateringRouter.get("/report", asyncRoute(async (req, res) => {
  const a = actor(req, "read"), { periodId } = z.strictObject({ periodId: id.optional() }).parse(req.query);
  if (periodId && !await prisma.cateringPeriod.findFirst({ where: { id: periodId, tenantId: a.tenantId }, select: { id: true } })) throw absent();
  const [row] = await prisma.$queryRaw<{ invoiceCount: bigint; serviceValue: Prisma.Decimal; feeBilled: Prisma.Decimal; feeReceived: Prisma.Decimal }[]>(Prisma.sql`
    SELECT COUNT(*)::bigint AS "invoiceCount", COALESCE(SUM(i."serviceValue"),0) AS "serviceValue", COALESCE(SUM(i."feeAmount"),0) AS "feeBilled", COALESCE(SUM(p.paid),0) AS "feeReceived"
    FROM "CateringFeeInvoice" i LEFT JOIN (SELECT "tenantId", "invoiceId", SUM(amount) AS paid FROM "CateringFeePayment" WHERE "tenantId" = ${a.tenantId} GROUP BY "tenantId", "invoiceId") p ON p."tenantId"=i."tenantId" AND p."invoiceId"=i.id
    WHERE i."tenantId"=${a.tenantId} ${periodId ? Prisma.sql`AND i."periodId"=${periodId}` : Prisma.empty}
  `);
  const billed = wholeRupiah(row?.feeBilled ?? 0), paid = wholeRupiah(row?.feeReceived ?? 0); if (paid > billed) throw new HttpError(409, "CATERING_RECONCILIATION_MISMATCH", "Pembayaran melebihi total fee. Rekonsiliasi diperlukan.");
  res.json({ invoiceCount: Number(wholeRupiah(row?.invoiceCount ?? 0n)), serviceValue: Number(wholeRupiah(row?.serviceValue ?? 0)), feeBilled: Number(billed), feeReceived: Number(paid), feeOutstanding: Number(billed - paid) });
}));
cateringRouter.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (uniqueConflict(error)) {
    res.status(409).json({ error: { code: "CATERING_UNIQUE_CONFLICT", message: "Data Catering yang sama telah tersimpan. Muat ulang untuk memeriksa riwayat sebelum mencoba kembali." } }); return;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2021", "P2022"].includes(error.code)) {
    res.status(503).json({ error: { code: "CATERING_NOT_READY", message: "Layanan Catering belum siap di server. Hubungi pengelola; data lama tidak diubah." } }); return;
  }
  next(error);
});
