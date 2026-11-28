import { beforeEach, describe, it, expect, vi } from "vitest";
import type { Request, Response } from "express";
import { activityRouter } from "./activity.js";
const s = vi.hoisted(() => ({
  record: null as any,
  audits: [] as any[],
  failAudit: false,
}));
vi.mock("./db.js", () => {
  const tx = {
    operationalActivity: {
      create: vi.fn(async ({ data }: any) => {
        s.record = { ...data, id: "synthetic-activity", revision: 1 };
        return { ...s.record };
      }),
      findFirst: vi.fn(async ({ where }: any) =>
        s.record &&
        s.record.tenantId === where.tenantId &&
        s.record.id === where.id
          ? { ...s.record }
          : null,
      ),
      updateMany: vi.fn(async ({ where, data }: any) => {
        if (
          !s.record ||
          s.record.tenantId !== where.tenantId ||
          s.record.revision !== where.revision
        )
          return { count: 0 };
        s.record = {
          ...s.record,
          category: data.category,
          revision: s.record.revision + 1,
        };
        return { count: 1 };
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: any) => {
        if (s.failAudit) throw Error("SYNTHETIC_AUDIT_FAILURE");
        s.audits.push(data);
        return data;
      }),
    },
  };
  return {
    prisma: {
      $transaction: async (fn: any) => {
        const old = structuredClone({ record: s.record, audits: s.audits });
        try {
          return await fn(tx);
        } catch (e) {
          s.record = old.record;
          s.audits = old.audits;
          throw e;
        }
      },
    },
  };
});
function call(
  method: string,
  url: string,
  body: unknown,
  tenantId = "tenant-a",
  role = "OWNER",
): Promise<any> {
  return new Promise((resolve) => {
    const req = {
      method,
      url,
      body,
      query: {},
      auth: { id: "synthetic-user", tenantId, role },
    } as unknown as Request;
    let status = 200;
    const res = {
      status: (value: number) => {
        status = value;
        return res;
      },
      json: (data: unknown) => resolve({ status, data }),
    } as unknown as Response;
    activityRouter(req, res, (error) =>
      resolve({ status: (error as any)?.status ?? 500, error }),
    );
  });
}
const input = {
  unitCode: "STORE",
  category: "SERVICE",
  noteDeidentified: "Synthetic operational note",
  occurredAt: "2026-11-01T00:00:00Z",
};
beforeEach(() => {
  s.record = null;
  s.audits = [];
  s.failAudit = false;
});
describe("F4 final decision contract with transaction stub; NOT PostgreSQL", () => {
  it("stores user's final override, not a separate suggestion", async () => {
    const result = await call("POST", "/", input);
    expect(result.status).toBe(201);
    expect(s.record.category).toBe("SERVICE");
    expect(s.audits[0].after.category).toBe("SERVICE");
  });
  it("corrects final category with revision and matching audit", async () => {
    await call("POST", "/", input);
    const r = await call("PATCH", "/synthetic-activity/category", {
      category: "SALES",
      expectedRevision: 1,
    });
    expect(r.status).toBe(200);
    expect(s.record.category).toBe("SALES");
    expect(s.record.revision).toBe(2);
    expect(s.audits.at(-1).action).toBe("correct_category");
  });
  it("rejects stale revision409 without changing final category/audit", async () => {
    await call("POST", "/", input);
    await call("PATCH", "/synthetic-activity/category", {
      category: "SALES",
      expectedRevision: 1,
    });
    const count = s.audits.length;
    const r = await call("PATCH", "/synthetic-activity/category", {
      category: "INVENTORY",
      expectedRevision: 1,
    });
    expect(r.status).toBe(409);
    expect(s.record.category).toBe("SALES");
    expect(s.audits).toHaveLength(count);
  });
  it("rejects cross-tenant correction without audit", async () => {
    await call("POST", "/", input);
    const r = await call(
      "PATCH",
      "/synthetic-activity/category",
      { category: "SALES", expectedRevision: 1 },
      "tenant-b",
    );
    expect(r.status).toBe(404);
    expect(s.record.category).toBe("SERVICE");
    expect(s.audits).toHaveLength(1);
  });
  it("rejects unauthorized correction403", async () => {
    await call("POST", "/", input);
    const r = await call(
      "PATCH",
      "/synthetic-activity/category",
      { category: "SALES", expectedRevision: 1 },
      "tenant-a",
      "ADMIN_STAFF",
    );
    expect(r.status).toBe(403);
    expect(s.record.revision).toBe(1);
  });
  it("runs correction/audit in one transaction callback; stub rolls back on audit failure", async () => {
    await call("POST", "/", input);
    s.failAudit = true;
    const r = await call("PATCH", "/synthetic-activity/category", {
      category: "SALES",
      expectedRevision: 1,
    });
    expect(r.status).toBe(500);
    expect(s.record.category).toBe("SERVICE");
    expect(s.record.revision).toBe(1);
    expect(s.audits).toHaveLength(1);
  });
  it("does not add no-op correction audit", async () => {
    await call("POST", "/", input);
    const r = await call("PATCH", "/synthetic-activity/category", {
      category: "SERVICE",
      expectedRevision: 1,
    });
    expect(r.status).toBe(200);
    expect(s.audits).toHaveLength(1);
    expect(s.record.revision).toBe(1);
  });
});
