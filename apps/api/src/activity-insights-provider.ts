import { z } from "zod";
import {
  activityCategories,
  activityUnits,
  type ActivityAggregate,
} from "@novo/contracts/activity";
import type {
  ActivityInsight,
  ActivityInsightReason,
} from "@novo/contracts/activity-insights";

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const advice = z
  .string()
  .trim()
  .min(1)
  .max(600)
  .refine(
    (value) => !/\p{N}/u.test(value),
    "Put quantities in facts, not narrative.",
  );
export const narrativeSchema = z.strictObject({
  headline: advice.pipe(z.string().max(160)),
  facts: z
    .array(z.strictObject({ category: z.enum(activityCategories), count }))
    .max(4),
  recommendations: z.array(advice).min(1).max(3),
});
function validActivityWindow(a: ActivityAggregate): boolean {
  const start = Date.parse(a.from),
    end = Date.parse(a.to);
  if (!(start < end) || end - start > 93 * 86400000) return false;
  const seen = new Set<string>();
  return a.days.every(({ day, count }) => {
    const utc = Date.parse(`${day}T00:00:00Z`);
    if (
      !Number.isFinite(utc) ||
      new Date(utc).toISOString().slice(0, 10) !== day ||
      seen.has(day) ||
      count === 0
    )
      return false;
    seen.add(day);
    const wibStart = Date.parse(`${day}T00:00:00+07:00`);
    return wibStart < end && wibStart + 86400000 > start;
  });
}
export const aggregateSchema = z
  .strictObject({
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    timezone: z.literal("Asia/Jakarta"),
    unitCode: z.enum(activityUnits).nullable(),
    total: count,
    categories: z.strictObject({
      INVENTORY: count,
      SALES: count,
      SERVICE: count,
      ADMINISTRATION: count,
    }),
    days: z
      .array(
        z.strictObject({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), count }),
      )
      .max(94),
  })
  .refine(
    (a) =>
      validActivityWindow(a) &&
      Object.values(a.categories).reduce((sum, n) => sum + n, 0) === a.total &&
      a.days.reduce((sum, day) => sum + day.count, 0) === a.total,
  );
export const insightSchema = z
  .strictObject({
    version: z.literal(1),
    mode: z.enum(["AGGREGATE_ONLY", "GENERATIVE"]),
    reason: z
      .enum([
        "DISABLED",
        "NOT_CONFIGURED",
        "EMPTY_DATA",
        "TIMEOUT",
        "UNAVAILABLE",
        "INVALID_RESPONSE",
      ])
      .nullable(),
    model: z.string().min(1).max(160).nullable(),
    aggregate: aggregateSchema,
    narrative: narrativeSchema,
  })
  .refine(
    (x) =>
      grounded(x.narrative, x.aggregate) &&
      (x.mode === "GENERATIVE"
        ? x.reason === null && x.model !== null
        : x.reason !== null && x.model === null),
  );

const activityHeadlines = new Set([
  "Ringkasan aktivitas tercatat",
  "Belum ada aktivitas pada periode ini",
  "Tinjau aktivitas penjualan",
]);
const activityRecommendations = new Set([
  "Periksa ketersediaan barang sebelum menentukan tindak lanjut.",
  "Tinjau distribusi kategori dan histori sebelum menentukan tindak lanjut operasional.",
  "Catat aktivitas operasional terlebih dahulu, lalu buat ringkasan kembali.",
]);
function grounded(
  narrative: z.infer<typeof narrativeSchema>,
  aggregate: ActivityAggregate,
) {
  return (
    activityHeadlines.has(narrative.headline) &&
    (narrative.headline !== "Belum ada aktivitas pada periode ini" ||
      aggregate.total === 0) &&
    narrative.recommendations.every((text) =>
      activityRecommendations.has(text),
    ) &&
    (narrative.headline !== "Tinjau aktivitas penjualan" ||
      aggregate.categories.SALES > 0) &&
    new Set(narrative.facts.map((fact) => fact.category)).size ===
      narrative.facts.length &&
    narrative.facts.every(
      (fact) =>
        fact.count > 0 && fact.count === aggregate.categories[fact.category],
    ) &&
    (aggregate.total === 0
      ? narrative.facts.length === 0
      : narrative.facts.length > 0)
  );
}
function fallback(
  aggregate: ActivityAggregate,
  reason: Exclude<ActivityInsightReason, null>,
): ActivityInsight {
  return {
    version: 1,
    mode: "AGGREGATE_ONLY",
    reason,
    model: null,
    aggregate,
    narrative: {
      headline: aggregate.total
        ? "Ringkasan aktivitas tercatat"
        : "Belum ada aktivitas pada periode ini",
      facts: activityCategories
        .filter((c) => aggregate.categories[c] > 0)
        .map((category) => ({
          category,
          count: aggregate.categories[category],
        })),
      recommendations: [
        aggregate.total
          ? "Tinjau distribusi kategori dan histori sebelum menentukan tindak lanjut operasional."
          : "Catat aktivitas operasional terlebih dahulu, lalu buat ringkasan kembali.",
      ],
    },
  };
}

// Only this allowlisted aggregate projection leaves the server. No IDs, notes, names, audit bodies or free-text prompts.
export function providerInput(aggregate: ActivityAggregate) {
  return aggregateSchema.parse(aggregate);
}
const outputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "facts", "recommendations"],
  properties: {
    headline: { type: "string" },
    facts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["category", "count"],
        properties: {
          category: { type: "string", enum: [...activityCategories] },
          count: { type: "integer" },
        },
      },
    },
    recommendations: { type: "array", items: { type: "string" } },
  },
};
async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw Error("EMPTY_BODY");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65536) throw Error("BODY_LIMIT");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
function outputText(payload: unknown): string {
  const result = z
    .object({
      status: z.literal("completed"),
      output: z.array(
        z
          .object({
            type: z.string(),
            content: z
              .array(
                z
                  .object({ type: z.string(), text: z.string().optional() })
                  .passthrough(),
              )
              .optional(),
          })
          .passthrough(),
      ),
    })
    .parse(payload);
  const text = result.output
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content ?? [])
    .filter((item) => item.type === "output_text")
    .map((item) => item.text ?? "")
    .join("");
  if (!text || text.length > 12000) throw Error("INVALID_OUTPUT");
  return text;
}
export async function generateActivityInsight(
  aggregate: ActivityAggregate,
  config: {
    enabled: boolean;
    apiKey?: string;
    model: string;
  },
  fetcher: typeof fetch = fetch,
): Promise<ActivityInsight> {
  const input = providerInput(aggregate);
  if (!input.total) return fallback(input, "EMPTY_DATA");
  if (!config.enabled) return fallback(input, "DISABLED");
  if (!config.apiKey?.trim()) return fallback(input, "NOT_CONFIGURED");
  let response: Response;
  try {
    response = await fetcher("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        model: config.model,
        store: false,
        max_output_tokens: 900,
        instructions:
          "Buat insight aktivitas koperasi dalam bahasa Indonesia. Gunakan hanya agregat terlampir. Bukan data pendapatan atau keuntungan; jangan simpulkan sebab, kinerja individu, atau keputusan keuangan. Kuantitas hanya di facts dan harus persis sesuai kategori/count sumber. Headline dan recommendations berisi saran kualitatif, tanpa angka. Jangan gunakan HTML. Kembalikan JSON sesuai schema. Headline hanya Ringkasan aktivitas tercatat atau Tinjau aktivitas penjualan (jika SALES positif). Recommendations hanya Tinjau distribusi kategori dan histori sebelum menentukan tindak lanjut operasional.",
        input: JSON.stringify(input),
        text: {
          format: {
            type: "json_schema",
            name: "novo_activity_insight",
            strict: true,
            schema: outputSchema,
          },
        },
      }),
    });
  } catch (error) {
    return fallback(
      input,
      error instanceof Error &&
        ["AbortError", "TimeoutError"].includes(error.name)
        ? "TIMEOUT"
        : "UNAVAILABLE",
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return fallback(input, "UNAVAILABLE");
  }
  try {
    const narrative = narrativeSchema.parse(
      JSON.parse(outputText(await boundedJson(response))),
    );
    if (!grounded(narrative, input)) return fallback(input, "INVALID_RESPONSE");
    return insightSchema.parse({
      version: 1,
      mode: "GENERATIVE",
      reason: null,
      model: config.model,
      aggregate: input,
      narrative,
    });
  } catch (error) {
    return fallback(
      input,
      error instanceof Error &&
        ["AbortError", "TimeoutError"].includes(error.name)
        ? "TIMEOUT"
        : "INVALID_RESPONSE",
    );
  }
}
