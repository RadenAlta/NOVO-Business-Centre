import { describe, expect, it, vi } from "vitest";
import type { ActivityAggregate } from "@novo/contracts/activity";
import {
  generateActivityInsight,
  insightSchema,
  providerInput,
} from "./activity-insights-provider.js";

const aggregate: ActivityAggregate = {
  from: "2026-11-01T00:00:00.000Z",
  to: "2026-11-02T00:00:00.000Z",
  timezone: "Asia/Jakarta",
  unitCode: "STORE",
  total: 3,
  categories: { INVENTORY: 1, SALES: 2, SERVICE: 0, ADMINISTRATION: 0 },
  days: [{ day: "2026-11-01", count: 3 }],
};
const narrative = {
  headline: "Tinjau aktivitas penjualan",
  facts: [{ category: "SALES", count: 2 }],
  recommendations: [
    "Periksa ketersediaan barang sebelum menentukan tindak lanjut.",
  ],
};
const config = {
  enabled: true,
  apiKey: "synthetic-test-key",
  model: "test-model",
};
const completed = (value: unknown) =>
  new Response(
    JSON.stringify({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(value) }],
        },
      ],
    }),
  );

describe("aggregate-only activity insight provider", () => {
  it("makes no network request until explicitly enabled and configured", async () => {
    const fetcher = vi.fn();
    const disabled = await generateActivityInsight(
      aggregate,
      { ...config, enabled: false },
      fetcher,
    );
    const missing = await generateActivityInsight(
      aggregate,
      { ...config, apiKey: undefined },
      fetcher,
    );
    expect(disabled.mode).toBe("AGGREGATE_ONLY");
    expect(disabled.reason).toBe("DISABLED");
    expect(missing.reason).toBe("NOT_CONFIGURED");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not send empty data and returns an explicit empty summary", async () => {
    const fetcher = vi.fn();
    const empty = {
      ...aggregate,
      total: 0,
      days: [],
      categories: { INVENTORY: 0, SALES: 0, SERVICE: 0, ADMINISTRATION: 0 },
    };
    const result = await generateActivityInsight(empty, config, fetcher);
    expect(result.reason).toBe("EMPTY_DATA");
    expect(result.narrative.facts).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(insightSchema.safeParse(result).success).toBe(true);
  });
  it("projects only aggregate fields, uses structured Responses output and disables storage", async () => {
    const fetcher = vi.fn().mockResolvedValue(completed(narrative));
    const result = await generateActivityInsight(aggregate, config, fetcher);
    expect(result.mode).toBe("GENERATIVE");
    expect(result.narrative).toEqual(narrative);
    const [url, init] = fetcher.mock.calls[0]!;
    const body = JSON.parse(init.body);
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(body.store).toBe(false);
    expect(body.text.format.type).toBe("json_schema");
    expect(JSON.parse(body.input)).toEqual(aggregate);
    expect(body.input).not.toMatch(/tenantId|userId|note|email|csrf|password/);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(() =>
      providerInput({
        ...aggregate,
        note: "must not leave",
      } as ActivityAggregate),
    ).toThrow();
  });
  it.each(["AbortError", "TimeoutError"])(
    "returns honest fallback on %s",
    async (name) => {
      const cause = new Error("synthetic private failure");
      cause.name = name;
      const result = await generateActivityInsight(
        aggregate,
        config,
        vi.fn().mockRejectedValue(cause),
      );
      expect(result.reason).toBe("TIMEOUT");
      expect(JSON.stringify(result)).not.toContain(cause.message);
    },
  );
  it("handles quota and network failure without exposing provider details", async () => {
    const quota = await generateActivityInsight(
      aggregate,
      config,
      vi.fn().mockResolvedValue(new Response("private", { status: 429 })),
    );
    const network = await generateActivityInsight(
      aggregate,
      config,
      vi.fn().mockRejectedValue(Error("private")),
    );
    expect(quota.reason).toBe("UNAVAILABLE");
    expect(network.reason).toBe("UNAVAILABLE");
  });
  it.each([
    { ...narrative, facts: [{ category: "SALES", count: 999 }] },
    { ...narrative, facts: [{ category: "SERVICE", count: 0 }] },
    { ...narrative, facts: [narrative.facts[0], narrative.facts[0]] },
    { ...narrative, recommendations: ["Pendapatan naik 90 persen."] },
    { ...narrative, secret: "extra field" },
  ])(
    "rejects invented counts, duplicate facts, hidden fields or narrative quantities",
    async (value) => {
      const result = await generateActivityInsight(
        aggregate,
        config,
        vi.fn().mockResolvedValue(completed(value)),
      );
      expect(result.reason).toBe("INVALID_RESPONSE");
      expect(result.mode).toBe("AGGREGATE_ONLY");
      expect(result.aggregate).toEqual(aggregate);
    },
  );
  it("rejects malformed, oversized, incomplete or refused provider output", async () => {
    for (const response of [
      new Response("invalid"),
      new Response("x".repeat(65537)),
      new Response(JSON.stringify({ status: "incomplete", output: [] })),
      new Response(
        JSON.stringify({
          status: "completed",
          output: [{ type: "message", content: [{ type: "refusal" }] }],
        }),
      ),
    ]) {
      const result = await generateActivityInsight(
        aggregate,
        config,
        vi.fn().mockResolvedValue(response),
      );
      expect(result.reason).toBe("INVALID_RESPONSE");
    }
  });
  it("fails before network for inconsistent or overflowing aggregate counts", async () => {
    const fetcher = vi.fn();
    await expect(
      generateActivityInsight({ ...aggregate, total: 999 }, config, fetcher),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("proposed grounded-prose security regression", () => {
  it.each([
    "Keuntungan meningkat pesat.",
    "Pendapatan turun dibanding kemarin.",
    "Penjualan berjumlah tiga kali lipat.",
    "Biaya operasional tidak ada.",
    "Sales doubled yesterday.",
  ])("rejects unsupported word-only claim: %s", async (headline) => {
    const result = await generateActivityInsight(
      aggregate,
      config,
      vi.fn().mockResolvedValue(completed({ ...narrative, headline })),
    );
    expect(result.mode).toBe("AGGREGATE_ONLY");
    expect(result.reason).toBe("INVALID_RESPONSE");
    expect(result.aggregate).toEqual(aggregate);
    expect(JSON.stringify(result)).not.toContain(headline);
  });
  it("rejects financial claims hidden in recommendations", async () => {
    const result = await generateActivityInsight(
      aggregate,
      config,
      vi.fn().mockResolvedValue(
        completed({
          ...narrative,
          recommendations: ["Keuntungan meningkat pesat."],
        }),
      ),
    );
    expect(result.reason).toBe("INVALID_RESPONSE");
    const falseEmpty = await generateActivityInsight(
      aggregate,
      config,
      vi.fn().mockResolvedValue(
        completed({
          ...narrative,
          headline: "Belum ada aktivitas pada periode ini",
        }),
      ),
    );
    expect(falseEmpty.reason).toBe("INVALID_RESPONSE");
  });
});

describe("proposed aggregate calendar and period validation", () => {
  it.each([
    { ...aggregate, from: aggregate.to, to: aggregate.from },
    { ...aggregate, to: "2027-11-01T00:00:00.000Z" },
    { ...aggregate, days: [{ day: "2026-99-99", count: 3 }] },
    {
      ...aggregate,
      days: [
        { day: "2026-11-01", count: 1 },
        { day: "2026-11-01", count: 2 },
      ],
    },
    { ...aggregate, days: [{ day: "2026-10-01", count: 3 }] },
  ])("rejects malformed aggregate before provider call", async (bad) => {
    const fetcher = vi.fn();
    await expect(
      generateActivityInsight(bad, config, fetcher),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    const start = Date.parse("2026-10-31T17:00:00.000Z");
    const bounded = {
      ...aggregate,
      from: new Date(start).toISOString(),
      to: new Date(start + 93 * 86400000).toISOString(),
    };
    expect(providerInput(bounded)).toEqual(bounded);
    expect(() =>
      providerInput({
        ...bounded,
        to: new Date(start + 93 * 86400000 + 1).toISOString(),
      }),
    ).toThrow();
    const wibDay = { ...bounded, to: "2026-11-01T17:00:00.000Z" };
    expect(providerInput(wibDay)).toEqual(wibDay);
    expect(() =>
      providerInput({ ...wibDay, days: [{ day: "2026-10-31", count: 3 }] }),
    ).toThrow();
    expect(() =>
      providerInput({ ...wibDay, days: [{ day: "2026-11-02", count: 3 }] }),
    ).toThrow();
    expect(
      providerInput({
        ...wibDay,
        from: "2026-11-01T05:00:00.000Z",
        to: "2026-11-01T06:00:00.000Z",
      }).total,
    ).toBe(3);
    for (const invalid of [
      { ...wibDay, to: wibDay.from },
      { ...wibDay, days: [{ day: "2026-11-01", count: -1 }] },
      {
        ...wibDay,
        total: 0,
        categories: { INVENTORY: 0, SALES: 0, SERVICE: 0, ADMINISTRATION: 0 },
        days: [{ day: "2026-11-01", count: 0 }],
      },
      {
        ...aggregate,
        from: "2026-02-27T17:00:00.000Z",
        to: "2026-03-03T17:00:00.000Z",
        days: [{ day: "2026-02-30", count: 3 }],
      },
      { ...wibDay, days: [{ day: "2026-11-01", count: 2 }] },
    ])
      expect(() => providerInput(invalid)).toThrow();
  });
});
