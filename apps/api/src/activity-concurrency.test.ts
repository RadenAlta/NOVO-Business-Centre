import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "./lib.js";
import type { AuthenticatedRequest } from "./types.js";
const state = vi.hoisted(() => ({
  record: { id: "synthetic", tenantId: "tenant-a", category: "SALES", revision: 1 },
  audit: vi.fn(),
}));
vi.mock("./db.js", () => {
  const tx = {
    operationalActivity: {
      findFirst: async () => ({ ...state.record }),
      updateMany: async ({ where, data }: { where: { tenantId: string; revision: number }; data: { category: string } }) => {
        if (where.tenantId !== state.record.tenantId || where.revision !== state.record.revision) return { count: 0 };
        state.record = { ...state.record, category: data.category, revision: state.record.revision + 1 };
        return { count: 1 };
      },
    },
    auditLog: { create: state.audit },
  };
  return { prisma: { $transaction: (operation: (value: typeof tx) => unknown) => operation(tx) } };
});
import { activityRouter } from "./activity.js";

describe("competing category requests using an optimistic storage mock", () => {
  beforeEach(() => {
    state.record = { id: "synthetic", tenantId: "tenant-a", category: "SALES", revision: 1 };
    state.audit.mockReset().mockResolvedValue({});
  });
  it("returns one success and one conflict with one category audit", async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as AuthenticatedRequest).auth = { id: "synthetic-owner", tenantId: "tenant-a", role: "OWNER", name: "Synthetic", email: "fake@example.test" };
      next();
    });
    app.use("/activities", activityRouter);
    app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      res.status(error instanceof HttpError ? error.status : 500).json({ code: error instanceof HttpError ? error.code : "ERROR" });
    });
    const results = await Promise.all(["SERVICE", "INVENTORY"].map((category) =>
      request(app).patch("/activities/synthetic/category").send({ category, expectedRevision: 1 })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(state.record.revision).toBe(2);
    expect(state.audit).toHaveBeenCalledTimes(1);
    expect(results.find((r) => r.status === 409)?.body.code).toBe("ACTIVITY_REVISION_CONFLICT");
  });
});
