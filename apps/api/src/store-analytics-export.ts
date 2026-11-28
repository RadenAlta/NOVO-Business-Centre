import { createHash } from "node:crypto";
import type {
  StoreExportErrorCode,
  StoreExportInput,
  StoreExportProvenance,
  StoreExportResult,
} from "@novo/contracts/store-analytics-export";

const SOURCE_MAX_CENTS = 99_999_999_999_999n; // Prisma Decimal(14,2), not CSV's wider edge.
const MAX_ROWS = 10_000;
const MAX_BYTES = 2 * 1024 * 1024;
export const STORE_ANALYTICS_CSV_HEADER =
  "occurred_at,product_name,category,quantity,total\n";
export class StoreExportError extends Error {
  constructor(public readonly code: StoreExportErrorCode) {
    super(`Store export rejected: ${code}`);
    this.name = "StoreExportError";
  }
}
function fail(code: StoreExportErrorCode): never {
  throw new StoreExportError(code);
}
function shape(
  value: unknown,
  keys: readonly string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    fail("INVALID_SHAPE");
  const fields = Object.getOwnPropertyDescriptors(value);
  if (
    Reflect.ownKeys(value).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(fields, k)) ||
    Object.values(fields).some((d) => !Object.hasOwn(d, "value"))
  )
    fail("INVALID_SHAPE");
}
function id(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
  )
    fail("INVALID_ID");
  return value;
}
function label(value: unknown): string {
  if (typeof value !== "string") fail("INVALID_LABEL");
  const trimmed = value.trim();
  if (
    !trimmed ||
    [...trimmed].length > 160 ||
    /[\u0000-\u001f\ud800-\udfff]/u.test(trimmed)
  )
    fail("INVALID_LABEL");
  // Prevent malformed surrogate strings; valid astral characters are allowed.
  return trimmed;
}
function cents(value: unknown): bigint {
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,2})?$/.test(value))
    fail("INVALID_MONEY");
  const [whole, fraction = ""] = value.split(".");
  const result = BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (result > SOURCE_MAX_CENTS) fail("INVALID_MONEY");
  return result;
}
function money(value: bigint): string {
  return `${value / 100n}.${String(value % 100n).padStart(2, "0")}`;
}
function civil(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  if (
    year < 1 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  )
    fail("INVALID_TIMESTAMP");
  return date.getTime();
}
function stamp(value: unknown): { micros: bigint; iso: string } {
  if (typeof value !== "string") fail("INVALID_TIMESTAMP");
  const m =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!m) fail("INVALID_TIMESTAMP");
  const ms = civil(
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6]),
  );
  const zone = m[8]!;
  let offset = 0;
  if (zone !== "Z") {
    const hours = Number(zone.slice(1, 3)),
      minutes = Number(zone.slice(4, 6));
    if (hours > 23 || minutes > 59) fail("INVALID_TIMESTAMP");
    offset = (hours * 60 + minutes) * (zone[0] === "+" ? 1 : -1);
  }
  const micros =
    BigInt(ms) * 1000n +
    BigInt((m[7] ?? "").padEnd(6, "0")) -
    BigInt(offset) * 60_000_000n;
  const flooredMs = micros >= 0n ? micros / 1000n : (micros - 999n) / 1000n;
  const isoSecond = new Date(Number(flooredMs)).toISOString().slice(0, 19);
  if (!/^\d{4}-/.test(isoSecond) || isoSecond.startsWith("0000-"))
    fail("INVALID_TIMESTAMP");
  const fraction = ((micros % 1_000_000n) + 1_000_000n) % 1_000_000n;
  return { micros, iso: `${isoSecond}.${String(fraction).padStart(6, "0")}Z` };
}
function day(value: unknown): bigint {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    fail("INVALID_PERIOD");
  try {
    return stamp(`${value}T00:00:00+07:00`).micros;
  } catch {
    return fail("INVALID_PERIOD");
  }
}
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
function hash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").toUpperCase();
}
function cell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Pure, synthetic-only mapper. Hashes establish integrity, never producer authorization. */
export function exportSyntheticStoreSnapshot(
  input: StoreExportInput,
): StoreExportResult {
  shape(input, ["snapshot", "expectedTenantId", "categories", "policy"]);
  const tenantId = id(input.expectedTenantId),
    { snapshot, categories, policy } = input;
  shape(snapshot, [
    "version",
    "source",
    "snapshotAt",
    "complete",
    "sales",
    "items",
  ]);
  if (
    snapshot.version !== "synthetic-store-snapshot-v1" ||
    snapshot.source !== "STORE_SYNTHETIC_FIXTURE"
  )
    fail("UNSUPPORTED_POLICY");
  if (snapshot.complete !== true) fail("INCOMPLETE_SNAPSHOT");
  if (!Array.isArray(snapshot.sales) || !Array.isArray(snapshot.items))
    fail("INVALID_SHAPE");
  shape(categories, ["version", "tenantId", "policy", "entries"]);
  if (id(categories.tenantId) !== tenantId) fail("FOREIGN_TENANT");
  if (categories.policy !== "EXPLICIT_SYNTHETIC_MAPPING")
    fail("UNSUPPORTED_POLICY");
  const categoryVersion = id(categories.version);
  if (!Array.isArray(categories.entries)) fail("INVALID_CATEGORY_MAP");
  const mapping = new Map<string, string>();
  for (const row of categories.entries) {
    shape(row, ["productId", "category"]);
    const productId = id(row.productId);
    if (mapping.has(productId)) fail("INVALID_CATEGORY_MAP");
    mapping.set(productId, label(row.category));
  }
  shape(policy, [
    "version",
    "currency",
    "exportedAt",
    "fromWib",
    "toExclusiveWib",
  ]);
  if (
    policy.version !== "store-completed-lines-v1" ||
    policy.currency !== "IDR"
  )
    fail("UNSUPPORTED_POLICY");
  const snapshotTime = stamp(snapshot.snapshotAt),
    exportTime = stamp(policy.exportedAt);
  if (exportTime.micros < snapshotTime.micros) fail("INVALID_TIMESTAMP");
  const start = day(policy.fromWib),
    end = day(policy.toExclusiveWib);
  if (end <= start) fail("INVALID_PERIOD");
  const sales = new Map<
    string,
    {
      id: string;
      at: ReturnType<typeof stamp>;
      total: bigint;
      status: string;
      lines: number;
      sum: bigint;
    }
  >();
  for (const row of snapshot.sales) {
    shape(row, [
      "id",
      "tenantId",
      "status",
      "occurredAt",
      "total",
      "refundSemantics",
    ]);
    const saleId = id(row.id);
    if (sales.has(saleId)) fail("DUPLICATE_SALE_ID");
    if (id(row.tenantId) !== tenantId) fail("FOREIGN_TENANT");
    if (row.status !== "COMPLETED" && row.status !== "VOIDED")
      fail("UNSUPPORTED_STATUS");
    if (row.refundSemantics !== "NONE") fail("UNSUPPORTED_REFUND");
    const at = stamp(row.occurredAt);
    if (at.micros > snapshotTime.micros) fail("INVALID_TIMESTAMP");
    sales.set(saleId, {
      id: saleId,
      at,
      total: cents(row.total),
      status: row.status,
      lines: 0,
      sum: 0n,
    });
  }
  const itemIds = new Set<string>();
  const normalizedItems: {
    id: string;
    saleId: string;
    productId: string;
    productName: string;
    quantity: number;
    unitPrice: string;
    subtotal: string;
  }[] = [];
  const selected: {
    saleId: string;
    itemId: string;
    productId: string;
    at: ReturnType<typeof stamp>;
    fields: string[];
    quantity: bigint;
    total: bigint;
  }[] = [];
  for (const row of snapshot.items) {
    shape(row, [
      "id",
      "saleId",
      "productId",
      "productName",
      "quantity",
      "unitPrice",
      "subtotal",
    ]);
    const itemId = id(row.id),
      saleId = id(row.saleId),
      productId = id(row.productId);
    if (itemIds.has(itemId)) fail("DUPLICATE_ITEM_ID");
    itemIds.add(itemId);
    const sale = sales.get(saleId);
    if (!sale) fail("ORPHAN_ITEM");
    if (
      typeof row.quantity !== "number" ||
      !Number.isSafeInteger(row.quantity) ||
      row.quantity < 1 ||
      row.quantity > 999
    )
      fail("INVALID_QUANTITY");
    const productName = label(row.productName),
      unitPrice = cents(row.unitPrice),
      subtotal = cents(row.subtotal);
    if (unitPrice < 1n || subtotal !== unitPrice * BigInt(row.quantity))
      fail("RECONCILIATION_FAILED");
    sale.lines++;
    sale.sum += subtotal;
    normalizedItems.push({
      id: itemId,
      saleId,
      productId,
      productName,
      quantity: row.quantity,
      unitPrice: money(unitPrice),
      subtotal: money(subtotal),
    });
    if (
      sale.status === "COMPLETED" &&
      start <= sale.at.micros &&
      sale.at.micros < end
    ) {
      const category = mapping.get(productId);
      if (category === undefined) fail("MISSING_CATEGORY");
      selected.push({
        saleId,
        itemId,
        productId,
        at: sale.at,
        fields: [
          sale.at.iso,
          productName,
          category,
          String(row.quantity),
          money(subtotal),
        ],
        quantity: BigInt(row.quantity),
        total: subtotal,
      });
      if (selected.length > MAX_ROWS) fail("TOO_MANY_ROWS");
    }
  }
  for (const sale of sales.values()) {
    if (!sale.lines) fail("MISSING_ITEMS");
    if (sale.sum !== sale.total) fail("RECONCILIATION_FAILED");
  }
  selected.sort((a, b) =>
    a.at.micros < b.at.micros
      ? -1
      : a.at.micros > b.at.micros
        ? 1
        : cmp(a.saleId, b.saleId) || cmp(a.itemId, b.itemId),
  );
  const csv =
    STORE_ANALYTICS_CSV_HEADER +
    selected.map((row) => row.fields.map(cell).join(",") + "\n").join("");
  const csvBytes = Buffer.byteLength(csv, "utf8");
  if (csvBytes > MAX_BYTES) fail("OUTPUT_TOO_LARGE");
  const revenue = selected.reduce((sum, row) => sum + row.total, 0n);
  const selectedSales = [...sales.values()].filter(
    (s) =>
      s.status === "COMPLETED" && start <= s.at.micros && s.at.micros < end,
  );
  if (revenue !== selectedSales.reduce((sum, s) => sum + s.total, 0n))
    fail("RECONCILIATION_FAILED");
  const summary = {
    saleCount: selectedSales.length,
    rowCount: selected.length,
    quantityTotal: String(
      selected.reduce((sum, row) => sum + row.quantity, 0n),
    ),
    revenue: money(revenue),
  };
  const csvSha256 = hash(csv);
  const canonicalSource = {
    version: snapshot.version,
    source: snapshot.source,
    complete: true,
    snapshotAt: snapshotTime.iso,
    sales: [...sales.values()]
      .sort((a, b) => cmp(a.id, b.id))
      .map((s) => ({
        id: s.id,
        tenantId,
        status: s.status,
        occurredAt: s.at.iso,
        total: money(s.total),
        refundSemantics: "NONE",
      })),
    items: normalizedItems.sort((a, b) => cmp(a.id, b.id)),
  };
  const categoryEntries = [...mapping.entries()].sort(([a], [b]) => cmp(a, b));
  const provenance: StoreExportProvenance = {
    contract: policy.version,
    source: snapshot.source,
    tenantId,
    snapshotAt: snapshotTime.iso,
    exportedAt: exportTime.iso,
    period: {
      fromWib: policy.fromWib,
      toExclusiveWib: policy.toExclusiveWib,
      timezone: "Asia/Jakarta",
    },
    currency: "IDR",
    statusPolicy: "CURRENT_COMPLETED_SNAPSHOT_NOT_EVENT_LEDGER",
    categoryPolicy: categories.policy,
    categoryVersion,
    categoryMapSha256: hash(
      JSON.stringify({
        tenantId,
        version: categoryVersion,
        policy: categories.policy,
        entries: categoryEntries,
      }),
    ),
    sourceSnapshotSha256: hash(JSON.stringify(canonicalSource)),
    csvSha256,
    complete: true,
    summary,
    excluded: {
      voidedSaleCount: [...sales.values()].filter((s) => s.status === "VOIDED")
        .length,
      outsideWindowSaleCount: [...sales.values()].filter(
        (s) =>
          s.status === "COMPLETED" &&
          (s.at.micros < start || s.at.micros >= end),
      ).length,
    },
    rows: selected.map((row, index) => ({
      record: index + 1,
      saleId: row.saleId,
      itemId: row.itemId,
      productId: row.productId,
    })),
  };
  const provenanceJson = JSON.stringify(provenance);
  return {
    csv,
    csvBytes,
    csvSha256,
    provenance,
    provenanceJson,
    provenanceSha256: hash(provenanceJson),
    summary,
  };
}
