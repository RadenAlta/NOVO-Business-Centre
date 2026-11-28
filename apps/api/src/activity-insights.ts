import { Prisma } from "@prisma/client";
import { Router, type Request } from "express";
import { z } from "zod";
import { activityUnits, canManageActivity } from "@novo/contracts/activity";
import { prisma } from "./db.js";
import { env } from "./env.js";
import { summarizeActivities } from "./activity.js";
import { generateActivityInsight, insightSchema } from "./activity-insights-provider.js";
import { asyncRoute, HttpError } from "./lib.js";
import type { AuthenticatedRequest } from "./types.js";

const feature = "ACTIVITY_INSIGHTS_V1";
const timestamp = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const inputSchema = z.strictObject({ from: timestamp, to: timestamp, unitCode: z.enum(activityUnits).optional() });
const actorFor = (request: Request) => {
  const actor = (request as AuthenticatedRequest).auth;
  if (!actor) throw new HttpError(401, "UNAUTHENTICATED", "Silakan masuk terlebih dahulu.");
  // Reuse the exact approved aggregate allowlist, never inherit finance permissions.
  if (!canManageActivity(actor.role, "aggregate")) throw new HttpError(403, "FORBIDDEN", "Anda tidak memiliki akses ke agregat aktivitas.");
  return actor;
};
export const activityInsightsRouter = Router();
activityInsightsRouter.post("/", asyncRoute(async (request, response) => {
  const actor = actorFor(request);
  const { from, to, unitCode } = inputSchema.parse(request.body);
  if (from >= to || to.getTime() - from.getTime() > 93 * 86400000) throw new HttpError(400, "VALIDATION_ERROR", "Pilih periode berurutan dengan rentang maksimal 93 hari.");
  // One grouped query gives a consistent snapshot. No raw note, creator, customer or financial row is read.
  const rows = await prisma.$queryRaw<Parameters<typeof summarizeActivities>[3]>(Prisma.sql`
    SELECT to_char("occurredAt" AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS day, category, COUNT(*) AS count
    FROM "OperationalActivity"
    WHERE "tenantId" = ${actor.tenantId} AND "occurredAt" >= ${from} AND "occurredAt" < ${to}
    ${unitCode ? Prisma.sql`AND "unitCode" = ${unitCode}::"OperationalActivityUnit"` : Prisma.empty}
    GROUP BY 1, 2 ORDER BY 1, 2
  `);
  const insight = await generateActivityInsight(summarizeActivities(from, to, unitCode ?? null, rows), {
    enabled: env.ACTIVITY_INSIGHTS_PROVIDER_ENABLED === "true", apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL,
  });
  const record = await prisma.$transaction(async tx => {
    const created = await tx.aiInteraction.create({ data: { tenantId: actor.tenantId, userId: actor.id, feature,
      prompt: JSON.stringify({ version: 1, aggregate: insight.aggregate }), response: JSON.stringify(insight), model: insight.model ?? "aggregate-only-v1" },
      select: { id: true, createdAt: true } });
    await tx.auditLog.create({ data: { tenantId: actor.tenantId, actorId: actor.id, action: "generate_activity_insight", entityType: "AiInteraction", entityId: created.id,
      after: { mode: insight.mode, reason: insight.reason, total: insight.aggregate.total } } });
    return created;
  });
  response.status(201).json({ ...record, insight });
}));
activityInsightsRouter.get("/", asyncRoute(async (request, response) => {
  const actor = actorFor(request); z.strictObject({}).parse(request.query);
  const records = await prisma.aiInteraction.findMany({ where: { tenantId: actor.tenantId, userId: actor.id, feature },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 10, select: { id: true, createdAt: true, response: true } });
  response.json({ data: records.map(record => {
    // Invalid/legacy content is visible as unavailable, never returned as unvalidated raw provider text.
    const parsed = insightSchema.safeParse((() => { try { return JSON.parse(record.response); } catch { return null; } })());
    return { id: record.id, createdAt: record.createdAt, insight: parsed.success ? parsed.data : null };
  }) });
}));
