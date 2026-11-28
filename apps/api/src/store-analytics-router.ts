import { Router, type RequestHandler } from "express";
import type {
  StoreExportInput,
  StoreExportPolicy,
} from "@novo/contracts/store-analytics-export";
import { asyncRoute, HttpError } from "./lib.js";
import { exportSyntheticStoreSnapshot } from "./store-analytics-export.js";
import type { AuthContext, AuthenticatedRequest } from "./types.js";

/** Technical input bounds, not permission to export operational data. */
export const STORE_EXPORT_SOURCE_LIMITS = Object.freeze({
  maxSales: 10_000,
  maxItems: 10_000,
  maxCategoryEntries: 10_000,
  maxSourceBytes: 8 * 1024 * 1024,
});
type SyntheticSource = Pick<StoreExportInput, "snapshot" | "categories">;
type SourceScope = Readonly<
  typeof STORE_EXPORT_SOURCE_LIMITS & {
    tenantId: string;
    fromWib: string;
    toExclusiveWib: string;
  }
>;

/** Explicit in-process synthetic injection only. No env/HTTP enablement or DB adapter. */
export interface SyntheticStoreExportDependencies {
  authorizeSyntheticExport: (
    actor: Readonly<AuthContext>,
  ) => boolean | Promise<boolean>;
  readSyntheticSnapshot: (
    scope: SourceScope,
  ) => SyntheticSource | Promise<SyntheticSource>;
  context: Readonly<StoreExportPolicy>;
}

function rejection(status: number, code: string): HttpError {
  return new HttpError(status, code, "Store analytics export is unavailable.");
}

/** Must follow NOVO authenticate/requireCsrf. Missing auth still fails closed. */
export function createStoreAnalyticsExportHandler(
  dependencies?: SyntheticStoreExportDependencies,
): RequestHandler {
  // Copy the explicit context once; HTTP input cannot configure this capability.
  const context = dependencies
    ? Object.freeze({ ...dependencies.context })
    : undefined;
  return asyncRoute(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const auth = (request as Partial<AuthenticatedRequest>).auth;
    if (!auth?.id || !auth.tenantId || !auth.role)
      throw rejection(401, "UNAUTHENTICATED");
    const actor = Object.freeze({ ...auth });
    if (!dependencies || !context) throw rejection(403, "FORBIDDEN");
    let allowed = false;
    try {
      allowed = (await dependencies.authorizeSyntheticExport(actor)) === true;
    } catch {
      throw rejection(403, "FORBIDDEN");
    }
    if (!allowed) throw rejection(403, "FORBIDDEN");
    // All scope/time comes from trusted actor and injected context, never the client.
    if (
      Object.keys(request.query ?? {}).length ||
      (request.body !== undefined &&
        (request.body === null ||
          typeof request.body !== "object" ||
          Object.keys(request.body).length))
    )
      throw rejection(400, "VALIDATION_ERROR");
    let source: SyntheticSource;
    try {
      source = await dependencies.readSyntheticSnapshot(
        Object.freeze({
          ...STORE_EXPORT_SOURCE_LIMITS,
          tenantId: actor.tenantId,
          fromWib: context.fromWib,
          toExclusiveWib: context.toExclusiveWib,
        }),
      );
    } catch {
      throw rejection(503, "STORE_EXPORT_UNAVAILABLE");
    }
    let payload: string;
    try {
      if (
        !source ||
        Object.keys(source).length !== 2 ||
        !Array.isArray(source.snapshot?.sales) ||
        !Array.isArray(source.snapshot?.items) ||
        !Array.isArray(source.categories?.entries) ||
        source.snapshot.sales.length > STORE_EXPORT_SOURCE_LIMITS.maxSales ||
        source.snapshot.items.length > STORE_EXPORT_SOURCE_LIMITS.maxItems ||
        source.categories.entries.length >
          STORE_EXPORT_SOURCE_LIMITS.maxCategoryEntries ||
        Buffer.byteLength(JSON.stringify(source), "utf8") >
          STORE_EXPORT_SOURCE_LIMITS.maxSourceBytes
      )
        throw new Error("Invalid bounded source");
      const result = exportSyntheticStoreSnapshot({
        ...source,
        expectedTenantId: actor.tenantId,
        policy: { ...context },
      });
      // One atomic JSON download holds the exact CSV/sidecar bytes plus their hashes.
      // Source IDs are private provenance only, never CSV columns or debug headers.
      payload = JSON.stringify({
        csv: result.csv,
        csvSha256: result.csvSha256,
        provenanceJson: result.provenanceJson,
        provenanceSha256: result.provenanceSha256,
      });
    } catch {
      throw rejection(422, "INVALID_STORE_EXPORT");
    }
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader(
      "Content-Disposition",
      'attachment; filename="store-synthetic-export.json"',
    );
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.send(payload);
  });
}

export function createStoreAnalyticsRouter(
  dependencies?: SyntheticStoreExportDependencies,
): Router {
  const router = Router();
  router.get("/export", createStoreAnalyticsExportHandler(dependencies));
  return router;
}
