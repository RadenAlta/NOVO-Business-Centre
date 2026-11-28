import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, RequestHandler, Response } from "express";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { StoreExportInput } from "@novo/contracts/store-analytics-export";
import type { AuthContext } from "./types.js";
import { HttpError } from "./lib.js";
import {
  createStoreAnalyticsExportHandler,
  createStoreAnalyticsRouter,
  STORE_EXPORT_SOURCE_LIMITS,
  type SyntheticStoreExportDependencies,
} from "./store-analytics-router.js";

// Replace the DB module before importing actual auth middleware: no Prisma construction.
const db = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("./db.js", () => ({
  prisma: { userSession: { findFirst: db.findFirst } },
}));
vi.mock("./env.js", () => ({ env: { WEB_ORIGIN: "http://localhost:5173" } }));
import { authenticate, requireCsrf, requireRoles } from "./auth.js";

const actor: AuthContext = {
  id: "synthetic-user",
  tenantId: "synthetic-tenant-a",
  role: "ANALYST",
  name: "Synthetic",
  email: "synthetic@example.test",
};
function sample(): StoreExportInput {
  return {
    expectedTenantId: actor.tenantId,
    snapshot: {
      version: "synthetic-store-snapshot-v1",
      source: "STORE_SYNTHETIC_FIXTURE",
      complete: true,
      snapshotAt: "2026-11-03T00:00:00Z",
      sales: [
        {
          id: "sale-private",
          tenantId: actor.tenantId,
          status: "COMPLETED",
          occurredAt: "2026-10-31T17:00:00Z",
          total: "0.30",
          refundSemantics: "NONE",
        },
      ],
      items: [
        {
          id: "item-private-a",
          saleId: "sale-private",
          productId: "product-private-a",
          productName: "Synthetic First",
          quantity: 1,
          unitPrice: "0.10",
          subtotal: "0.10",
        },
        {
          id: "item-private-b",
          saleId: "sale-private",
          productId: "product-private-b",
          productName: "Synthetic Second",
          quantity: 4,
          unitPrice: "0.05",
          subtotal: "0.20",
        },
      ],
    },
    categories: {
      version: "synthetic-taxonomy-v1",
      tenantId: actor.tenantId,
      policy: "EXPLICIT_SYNTHETIC_MAPPING",
      entries: [
        { productId: "product-private-a", category: "A" },
        { productId: "product-private-b", category: "B" },
      ],
    },
    policy: {
      version: "store-completed-lines-v1",
      currency: "IDR",
      exportedAt: "2026-11-03T01:00:00Z",
      fromWib: "2026-11-01",
      toExclusiveWib: "2026-11-02",
    },
  };
}
function fixture(input = sample(), authorized = true) {
  const authorizeSyntheticExport = vi.fn(() => authorized);
  const readSyntheticSnapshot = vi.fn<
    SyntheticStoreExportDependencies["readSyntheticSnapshot"]
  >(() => ({
    snapshot: input.snapshot,
    categories: input.categories,
  }));
  const dependencies: SyntheticStoreExportDependencies = {
    authorizeSyntheticExport,
    readSyntheticSnapshot,
    context: input.policy,
  };
  return { dependencies, authorizeSyntheticExport, readSyntheticSnapshot };
}
type Outcome = {
  error?: HttpError;
  payload?: string;
  headers: Record<string, string>;
};
/** Invoke Express handlers/router in process. No supertest/listen, socket or HTTP server. */
async function invoke(
  handler: RequestHandler,
  options: {
    auth?: AuthContext | null;
    query?: Record<string, unknown>;
    headers?: Record<string, string>;
    body?: unknown;
    middleware?: RequestHandler[];
    method?: string;
  } = {},
): Promise<Outcome> {
  const headers: Record<string, string> = {};
  const req = {
    method: options.method ?? "GET",
    url: "/export",
    query: options.query ?? {},
    body: options.body,
    auth: options.auth === null ? undefined : (options.auth ?? actor),
    header: (name: string) => options.headers?.[name.toLowerCase()],
  } as unknown as Request;
  return new Promise((resolve, reject) => {
    const res = {
      setHeader: (name: string, value: string) => {
        headers[name] = value;
      },
      send: (payload: string) => resolve({ payload, headers }),
    } as unknown as Response;
    const chain = [...(options.middleware ?? []), handler];
    const next = (error?: unknown): void => {
      if (error) {
        resolve({ error: error as HttpError, headers });
        return;
      }
      const current = chain.shift();
      if (!current) {
        resolve({ headers });
        return;
      }
      try {
        Promise.resolve(current(req, res, next)).catch(reject);
      } catch (e) {
        reject(e);
      }
    };
    next();
  });
}
const run = (f = fixture(), options: Parameters<typeof invoke>[1] = {}) =>
  invoke(createStoreAnalyticsExportHandler(f.dependencies), options);
function bundle(outcome: Outcome) {
  expect(outcome.error).toBeUndefined();
  const data = JSON.parse(outcome.payload!) as {
    csv: string;
    csvSha256: string;
    provenanceJson: string;
    provenanceSha256: string;
  };
  return { ...data, provenance: JSON.parse(data.provenanceJson) };
}
async function denied(input: StoreExportInput, status = 422) {
  const result = await run(fixture(input));
  expect(result.error?.status).toBe(status);
  expect(result.payload).toBeUndefined();
  expect(JSON.stringify(result)).not.toMatch(
    /sale-private|item-private|stack|password|SECRET/,
  );
}
function bulk(count: number, wide = false) {
  const input = sample();
  input.snapshot.sales = [
    {
      ...input.snapshot.sales[0]!,
      total: `${Math.floor(count / 100)}.${String(count % 100).padStart(2, "0")}`,
    },
  ];
  input.snapshot.items = Array.from({ length: count }, (_, n) => ({
    ...input.snapshot.items[0]!,
    id: `item-${String(n).padStart(5, "0")}`,
    productName: wide ? "X".repeat(160) : "Synthetic",
    quantity: 1,
    unitPrice: "0.01",
    subtotal: "0.01",
  }));
  input.categories.entries = [
    { productId: "product-private-a", category: wide ? "Y".repeat(160) : "A" },
  ];
  return input;
}

beforeEach(() => {
  db.findFirst.mockReset();
});
describe("Store router unit scope — injected synthetic capability only", () => {
  it("rejects absent authentication before invoking policy or source", async () => {
    const f = fixture();
    const r = await run(f, { auth: null });
    expect(r.error?.status).toBe(401);
    expect(f.authorizeSyntheticExport).not.toHaveBeenCalled();
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
  it("rejects unauthorized actor without reading data", async () => {
    const f = fixture(sample(), false);
    expect((await run(f)).error?.status).toBe(403);
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
  it("accepts explicitly injected mock capability", async () => {
    expect(bundle(await run()).provenance.source).toBe(
      "STORE_SYNTHETIC_FIXTURE",
    );
  });
  it("default denies even SUPER_ADMIN", async () => {
    expect(
      (
        await invoke(createStoreAnalyticsExportHandler(), {
          auth: { ...actor, role: "SUPER_ADMIN" },
        })
      ).error?.status,
    ).toBe(403);
  });
  it("client flags cannot enable default runtime", async () => {
    const r = await invoke(createStoreAnalyticsExportHandler(), {
      query: { enabled: true, capability: true },
      headers: { "x-export-enable": "true" },
    });
    expect(r.error?.status).toBe(403);
    expect(r.payload).toBeUndefined();
  });
  it("supplies immutable trusted tenant and explicit bounded source scope", async () => {
    const f = fixture();
    await run(f);
    expect(f.readSyntheticSnapshot).toHaveBeenCalledWith({
      ...STORE_EXPORT_SOURCE_LIMITS,
      tenantId: actor.tenantId,
      fromWib: "2026-11-01",
      toExclusiveWib: "2026-11-02",
    });
    expect(Object.isFrozen(f.readSyntheticSnapshot.mock.calls[0]![0])).toBe(
      true,
    );
  });
  it("rejects client tenant override without reading source", async () => {
    const f = fixture();
    expect(
      (await run(f, { query: { tenantId: "foreign" } })).error?.status,
    ).toBe(400);
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
  it("rejects body capability and tenant override", async () => {
    const f = fixture();
    expect(
      (await run(f, { body: { tenantId: "foreign", export: true } })).error
        ?.status,
    ).toBe(400);
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
  it("foreign tenant never returned", async () => {
    const i = sample();
    i.snapshot.sales[0]!.tenantId = "foreign";
    await denied(i);
  });
  it("foreign category tenant never returned", async () => {
    const i = sample();
    i.categories.tenantId = "foreign";
    await denied(i);
  });
  it("authorization failures conceal source existence and details", async () => {
    const f = fixture(sample(), false);
    f.readSyntheticSnapshot.mockImplementation(() => {
      throw new Error("SECRET");
    });
    const r = await run(f);
    expect(r.error?.status).toBe(403);
    expect(JSON.stringify(r)).not.toContain("SECRET");
  });
  it("policy exception fails closed", async () => {
    const f = fixture();
    f.authorizeSyntheticExport.mockImplementation(() => {
      throw new Error("SECRET");
    });
    expect((await run(f)).error?.status).toBe(403);
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
  it("reconciles exact0.30 without float money conversion", async () => {
    const b = bundle(await run());
    expect(b.provenance.summary.revenue).toBe("0.30");
    expect(b.csv).toContain(",1,0.10\n");
    expect(b.csv).toContain(",4,0.20\n");
  });
  it("exports quantity5, two item lines, one sale", async () => {
    const b = bundle(await run());
    expect(b.provenance.summary).toEqual({
      saleCount: 1,
      rowCount: 2,
      quantityTotal: "5",
      revenue: "0.30",
    });
    expect(b.csv.trimEnd().split("\n")).toHaveLength(3);
  });
  it("rejects numeric money rather than converting", async () => {
    const i = sample();
    Object.assign(i.snapshot.sales[0]!, { total: 0.3 });
    await denied(i);
  });
  it("rejects header/item disagreement", async () => {
    const i = sample();
    i.snapshot.sales[0]!.total = "0.31";
    await denied(i);
  });
  it("preserves distinct identical projected rows", async () => {
    const b = bundle(await run(fixture(bulk(2))));
    expect(b.csv.trimEnd().split("\n").slice(1)[0]).toBe(
      b.csv.trimEnd().split("\n").slice(1)[1],
    );
    expect(b.provenance.rows).toHaveLength(2);
  });
  it("declares COMPLETED snapshot not event ledger", async () => {
    expect(bundle(await run()).provenance.statusPolicy).toBe(
      "CURRENT_COMPLETED_SNAPSHOT_NOT_EVENT_LEDGER",
    );
  });
  it("excludes VOIDED snapshot sale", async () => {
    const i = sample();
    i.snapshot.sales[0]!.status = "VOIDED";
    const b = bundle(await run(fixture(i)));
    expect(b.provenance.summary.rowCount).toBe(0);
    expect(b.provenance.excluded.voidedSaleCount).toBe(1);
  });
  it("rejects unsupported refund", async () => {
    const i = sample();
    Object.assign(i.snapshot.sales[0]!, { refundSemantics: "REFUNDED" });
    await denied(i);
  });
  it("rejects unsupported status", async () => {
    const i = sample();
    Object.assign(i.snapshot.sales[0]!, { status: "REFUNDED" });
    await denied(i);
  });
  it("rejects missing category", async () => {
    const i = sample();
    i.categories.entries = [];
    await denied(i);
  });
  it("rejects incorrect category policy", async () => {
    const i = sample();
    Object.assign(i.categories, { policy: "CURRENT_PRODUCT" });
    await denied(i);
  });
  it("rejects unexpected source", async () => {
    const i = sample();
    Object.assign(i.snapshot, { source: "LIVE_STORE" });
    await denied(i);
  });
  it("rejects unexpected version", async () => {
    const i = sample();
    Object.assign(i.policy, { version: "future-v2" });
    await denied(i);
  });
  it.each(["customerEmail", "costPrice", "token"])(
    "rejects extra sensitive field %s",
    async (field) => {
      const i = sample();
      Object.assign(i.snapshot.items[0]!, { [field]: "SECRET" });
      await denied(i);
    },
  );
  it("CSV has only approved fields and no private IDs", async () => {
    const b = bundle(await run());
    expect(b.csv.split("\n")[0]).toBe(
      "occurred_at,product_name,category,quantity,total",
    );
    expect(b.csv).not.toMatch(/private|tenant|customer|cost|token|password/i);
    expect(b.provenance.rows[0].itemId).toBe("item-private-a");
  });
  it("rejects CSV above2MiB without partial download", async () => {
    await denied(bulk(10_000, true));
  });
  it("accepts exactly10000 rows", async () => {
    expect(
      bundle(await run(fixture(bulk(10_000)))).provenance.summary.rowCount,
    ).toBe(10_000);
  });
  it("rejects10001 source items", async () => {
    await denied(bulk(10_001));
  });
  it("rejects10001 source sales even outside selected output", async () => {
    const i = sample();
    i.snapshot.sales = Array.from({ length: 10_001 }, (_, n) => ({
      ...i.snapshot.sales[0]!,
      id: `sale-${n}`,
    }));
    await denied(i);
  });
  it("rejects incomplete source snapshot", async () => {
    const i = sample();
    Object.assign(i.snapshot, { complete: false });
    await denied(i);
  });
  it("provider failure never releases a partial file or exception secret", async () => {
    const f = fixture();
    f.readSyntheticSnapshot.mockImplementation(() => {
      throw new Error("SECRET internal source IDs");
    });
    const r = await run(f);
    expect(r.error?.status).toBe(503);
    expect(r.payload).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain("SECRET");
  });
  it("mapper failure has safe fixed error and no download headers", async () => {
    const i = sample();
    i.snapshot.items = [];
    const r = await run(fixture(i));
    expect(r.error?.code).toBe("INVALID_STORE_EXPORT");
    expect(r.headers["Content-Disposition"]).toBeUndefined();
    expect(r.payload).toBeUndefined();
  });
  it("sets safe download type, filename and no-store", async () => {
    const r = await run();
    expect(r.headers).toEqual({
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition":
        'attachment; filename="store-synthetic-export.json"',
      "X-Content-Type-Options": "nosniff",
    });
  });
  it("byte hashes cover exact CSV and sidecar JSON", async () => {
    const b = bundle(await run());
    for (const [value, hash] of [
      [b.csv, b.csvSha256],
      [b.provenanceJson, b.provenanceSha256],
    ])
      expect(
        createHash("sha256").update(value!).digest("hex").toUpperCase(),
      ).toBe(hash);
  });
  it("deterministic export with explicit context", async () => {
    expect((await run()).payload).toBe((await run()).payload);
  });
  it("Express router dispatches GET export in process", async () => {
    expect(
      bundle(await invoke(createStoreAnalyticsRouter(fixture().dependencies)))
        .csv,
    ).toContain("0.10");
  });
  it("unmatched router paths do not read data", async () => {
    const f = fixture();
    const r = await invoke(createStoreAnalyticsRouter(f.dependencies), {
      method: "POST",
    });
    expect(r.payload).toBeUndefined();
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
});

describe("actual NOVO auth/CSRF/role middleware with DB-module stub, no listener", () => {
  it("actual authenticate rejects missing cookie before export", async () => {
    const f = fixture();
    const r = await run(f, {
      auth: null,
      middleware: [authenticate, requireCsrf],
    });
    expect(r.error?.status).toBe(401);
    expect(db.findFirst).not.toHaveBeenCalled();
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
  it("actual authenticate rejects invalid session", async () => {
    db.findFirst.mockResolvedValue(null);
    const r = await run(fixture(), {
      auth: null,
      headers: { cookie: "novo_session=synthetic-token" },
      middleware: [authenticate, requireCsrf],
    });
    expect(r.error?.status).toBe(401);
  });
  it("actual authenticate rejects session/user tenant mismatch", async () => {
    db.findFirst.mockResolvedValue({
      id: "session",
      tenantId: "foreign",
      user: { ...actor, active: true },
    });
    const f = fixture();
    const r = await run(f, {
      auth: null,
      headers: { cookie: "novo_session=synthetic-token" },
      middleware: [authenticate, requireCsrf],
    });
    expect(r.error?.status).toBe(401);
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
  it("actual authenticate supplies trusted actor; GET follows existing CSRF exemption", async () => {
    db.findFirst.mockResolvedValue({
      id: "session",
      tenantId: actor.tenantId,
      user: { ...actor, active: true },
      csrfTokenHash: "synthetic",
    });
    const f = fixture();
    expect(
      bundle(
        await run(f, {
          auth: null,
          headers: { cookie: "novo_session=synthetic-token" },
          middleware: [authenticate, requireCsrf],
        }),
      ).provenance.tenantId,
    ).toBe(actor.tenantId);
    expect(f.authorizeSyntheticExport).toHaveBeenCalledWith(
      expect.objectContaining({ id: actor.id, tenantId: actor.tenantId }),
    );
  });
  it("actual role denial cannot invoke source", async () => {
    const f = fixture();
    const r = await run(f, { middleware: [requireRoles("OWNER")] });
    expect(r.error?.status).toBe(403);
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
  it("existing delegated-role semantics do not grant export capability", async () => {
    const r = await invoke(createStoreAnalyticsExportHandler(), {
      auth: { ...actor, role: "CHAIRMAN" },
      middleware: [requireRoles("ANALYST")],
    });
    expect(r.error?.status).toBe(403);
  });
  it("actual CSRF rejects mutation without valid session before source", async () => {
    const f = fixture();
    const r = await run(f, { method: "POST", middleware: [requireCsrf] });
    expect(r.error?.status).toBe(401);
    expect(f.readSyntheticSnapshot).not.toHaveBeenCalled();
  });
});

describe("actual app registration static checks only; full app not imported", () => {
  it("mounts default-disabled router after actual auth and CSRF", () => {
    const src = readFileSync(new URL("./app.ts", import.meta.url), "utf8");
    const mount = src.indexOf(
      'api.use("/analytics/store", createStoreAnalyticsRouter());',
    );
    expect(mount).toBeGreaterThan(src.indexOf("api.use(authenticate);"));
    expect(mount).toBeGreaterThan(src.indexOf("api.use(requireCsrf);"));
    expect(src.match(/createStoreAnalyticsRouter\(/g)).toHaveLength(1);
  });
  it("router has no DB, auth-module initialization, HTTP, process or runtime flag imports", () => {
    const src = readFileSync(
      new URL("./store-analytics-router.ts", import.meta.url),
      "utf8",
    );
    expect(src).not.toMatch(
      /from ["'](?:.*db\.js|.*auth\.js|@prisma|node:|https?|.*env\.js)/,
    );
    expect(src).not.toMatch(/process\.env|fetch\(|\.listen\(|console\./);
  });
  it("retains existing sales and dashboard registration", () => {
    const src = readFileSync(new URL("./app.ts", import.meta.url), "utf8");
    expect(src).toContain('api.get("/sales", requireRoles(...storeReadRoles)');
    expect(src).toContain('api.get("/dashboard"');
  });
});
