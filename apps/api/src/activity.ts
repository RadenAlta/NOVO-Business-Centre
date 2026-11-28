import { Prisma } from "@prisma/client";
import { Router, type Request } from "express";
import { z } from "zod";
import { activityCategories, activityUnits, canManageActivity, type ActivityAggregate } from "@novo/contracts/activity";
import { prisma } from "./db.js";
import { asyncRoute, HttpError } from "./lib.js";
import type { AuthenticatedRequest } from "./types.js";

const category = z.enum(activityCategories);
const unitCode = z.enum(activityUnits);
const timestamp = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const activityId = z.string().min(1).max(128);
const create = z.strictObject({
  unitCode,
  category,
  noteDeidentified: z.string().trim().min(3).max(500),
  occurredAt: timestamp,
});
const correction = z.strictObject({ category, expectedRevision: z.int().min(1).max(2147483646) });
const filters = z.strictObject({ unitCode: unitCode.optional(), from: timestamp.optional(), to: timestamp.optional() });
const history = filters.extend({
  category: category.optional(),
  cursor: activityId.optional(),
  limit: z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.int().max(100)).optional(),
});
const aggregate = filters.required({ from: true, to: true });
const recordSelect = {
  id: true, unitCode: true, category: true, noteDeidentified: true, occurredAt: true, revision: true,
} satisfies Prisma.OperationalActivitySelect;

function actorFor(request: Request, action: Parameters<typeof canManageActivity>[1]) {
  const actor = (request as AuthenticatedRequest).auth;
  if (!actor) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required.");
  if (!canManageActivity(actor.role, action)) throw new HttpError(403, "FORBIDDEN", "You do not have access to this action.");
  return actor;
}

function checkWindow(from?: Date, to?: Date) {
  if (from && to && from >= to) throw new HttpError(400, "VALIDATION_ERROR", "The start must precede the end.");
}

const notFound = () => new HttpError(404, "NOT_FOUND", "Activity not found.");
export const activityRouter = Router();

activityRouter.post("/", asyncRoute(async (request, response) => {
  const actor = actorFor(request, "create");
  const input = create.parse(request.body);
  const record = await prisma.$transaction(async (tx) => {
    const created = await tx.operationalActivity.create({
      data: { ...input, tenantId: actor.tenantId, createdById: actor.id }, select: recordSelect,
    });
    await tx.auditLog.create({ data: {
      tenantId: actor.tenantId, actorId: actor.id, action: "create", entityType: "OperationalActivity", entityId: created.id,
      after: { unitCode: created.unitCode, category: created.category, revision: created.revision },
    } });
    return created;
  });
  response.status(201).json(record);
}));

activityRouter.get("/", asyncRoute(async (request, response) => {
  const { tenantId } = actorFor(request, "history");
  const { unitCode, category, from, to, cursor, limit = 25 } = history.parse(request.query);
  checkWindow(from, to);
  const where = { tenantId, unitCode, category, occurredAt: { gte: from, lt: to } };
  const boundary = cursor ? await prisma.operationalActivity.findFirst({
    where: { ...where, id: cursor }, select: { id: true, occurredAt: true },
  }) : undefined;
  if (cursor && !boundary) throw new HttpError(400, "INVALID_CURSOR", "Activity cursor is unavailable for these filters.");
  const rows = await prisma.operationalActivity.findMany({
    where: { ...where, OR: boundary ? [
      { occurredAt: { lt: boundary.occurredAt } },
      { occurredAt: boundary.occurredAt, id: { lt: boundary.id } },
    ] : undefined },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: limit + 1, select: recordSelect,
  });
  const data = rows.slice(0, limit);
  response.json({ data, nextCursor: rows.length > limit ? data.at(-1)?.id ?? null : null });
}));

activityRouter.get("/aggregate", asyncRoute(async (request, response) => {
  const { tenantId } = actorFor(request, "aggregate");
  const { from, to, unitCode } = aggregate.parse(request.query);
  checkWindow(from, to);
  if (to.getTime() - from.getTime() > 366 * 86400000) {
    throw new HttpError(400, "VALIDATION_ERROR", "Select a period of at most 366 days.");
  }
  const rows = await prisma.$queryRaw<{ day: string; category: (typeof activityCategories)[number]; count: bigint }[]>(Prisma.sql`
    SELECT to_char("occurredAt" AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS day, category, COUNT(*) AS count
    FROM "OperationalActivity"
    WHERE "tenantId" = ${tenantId} AND "occurredAt" >= ${from} AND "occurredAt" < ${to}
    ${unitCode ? Prisma.sql`AND "unitCode" = ${unitCode}::"OperationalActivityUnit"` : Prisma.empty}
    GROUP BY 1, 2 ORDER BY 1, 2
  `);
  response.json(summarizeActivities(from, to, unitCode ?? null, rows));
}));

export function summarizeActivities(from: Date, to: Date, unitCode: ActivityAggregate["unitCode"], rows: {
  day: string; category: (typeof activityCategories)[number]; count: bigint;
}[]): ActivityAggregate {
  const result: ActivityAggregate = {
    from: from.toISOString(), to: to.toISOString(), unitCode, timezone: "Asia/Jakarta",
    total: 0, categories: { INVENTORY: 0, SALES: 0, SERVICE: 0, ADMINISTRATION: 0 }, days: [],
  };
  const days = new Map<string, number>();
  for (const { day, category, count } of rows) {
    const n = Number(count);
    result.total += n;
    result.categories[category] += n;
    days.set(day, (days.get(day) ?? 0) + n);
  }
  result.days = [...days].map(([day, count]) => ({ day, count }));
  return result;
}

activityRouter.get("/:id", asyncRoute(async (request, response) => {
  const { tenantId } = actorFor(request, "history");
  const record = await prisma.operationalActivity.findFirst({
    where: { tenantId, id: activityId.parse(request.params.id) }, select: recordSelect,
  });
  if (!record) throw notFound();
  response.json(record);
}));

activityRouter.patch("/:id/category", asyncRoute(async (request, response) => {
  const actor = actorFor(request, "correct");
  const id = activityId.parse(request.params.id);
  const { category, expectedRevision } = correction.parse(request.body);
  const where = { tenantId: actor.tenantId, id };
  const conflict = () => new HttpError(409, "ACTIVITY_REVISION_CONFLICT", "Activity changed. Reload before correcting it.");
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.operationalActivity.findFirst({ where, select: recordSelect });
    if (!current) throw notFound();
    if (current.revision !== expectedRevision) throw conflict();
    if (current.category === category) return current;
    const change = await tx.operationalActivity.updateMany({
      where: { ...where, revision: expectedRevision },
      data: { category, revision: { increment: 1 } },
    });
    if (change.count !== 1) throw conflict();
    const revision = current.revision + 1;
    await tx.auditLog.create({ data: {
      tenantId: actor.tenantId, actorId: actor.id, action: "correct_category", entityType: "OperationalActivity", entityId: id,
      before: { unitCode: current.unitCode, category: current.category, revision: current.revision },
      after: { unitCode: current.unitCode, category, revision },
    } });
    return { ...current, category, revision };
  });
  response.json(result);
}));

activityRouter.get("/:id/audit", asyncRoute(async (request, response) => {
  const { tenantId } = actorFor(request, "audit");
  const id = activityId.parse(request.params.id);
  const record = await prisma.operationalActivity.findFirst({ where: { tenantId, id }, select: { id: true } });
  if (!record) throw notFound();
  const data = await prisma.auditLog.findMany({
    where: { tenantId, entityType: "OperationalActivity", entityId: id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100,
    select: { actorId: true, action: true, createdAt: true, before: true, after: true },
  });
  response.json({ data });
}));
