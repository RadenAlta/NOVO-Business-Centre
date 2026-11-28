import { describe, expect, it, vi } from "vitest";
import type { StoreExportInput } from "@novo/contracts/store-analytics-export";
import {
  exportSyntheticStoreSnapshot as exportSnapshot,
  StoreExportError,
} from "./store-analytics-export.js";

function sample(): StoreExportInput {
  return {
    expectedTenantId: "synthetic-tenant-a",
    snapshot: {
      version: "synthetic-store-snapshot-v1",
      source: "STORE_SYNTHETIC_FIXTURE",
      complete: true,
      snapshotAt: "2026-11-03T00:00:00Z",
      sales: [
        {
          id: "sale-private",
          tenantId: "synthetic-tenant-a",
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
      tenantId: "synthetic-tenant-a",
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
// Use real Decimal(14,2) prices:1×0.10 and4×0.05, total0.30/5units/2lines.
function valid(): StoreExportInput {
  return sample();
}
function reject(input: StoreExportInput, code: string) {
  try {
    exportSnapshot(input);
    throw new Error("EXPECTED_REJECTION");
  } catch (error) {
    expect(error).toBeInstanceOf(StoreExportError);
    expect((error as StoreExportError).code).toBe(code);
  }
}
function many(
  count: number,
  label = "Synthetic Bulk",
  category = "Bulk",
): StoreExportInput {
  const input = valid();
  const sales: StoreExportInput["snapshot"]["sales"][number][] = [],
    items: StoreExportInput["snapshot"]["items"][number][] = [];
  for (let i = 0; i < count; i++) {
    sales.push({ ...input.snapshot.sales[0]!, id: `sale-${i}`, total: "0.01" });
    items.push({
      id: `item-${i}`,
      saleId: `sale-${i}`,
      productId: "bulk-product",
      productName: label,
      quantity: 1,
      unitPrice: "0.01",
      subtotal: "0.01",
    });
  }
  input.snapshot.sales = sales;
  input.snapshot.items = items;
  input.categories.entries = [{ productId: "bulk-product", category }];
  return input;
}
describe("pure synthetic Store export", () => {
  it("maps exact totals, five quantities and two lines, with header count distinct", () => {
    const output = exportSnapshot(valid());
    expect(output.summary).toEqual({
      saleCount: 1,
      rowCount: 2,
      quantityTotal: "5",
      revenue: "0.30",
    });
    expect(output.csv.split("\n")).toHaveLength(4);
    expect(
      output.csv.startsWith(
        "occurred_at,product_name,category,quantity,total\n",
      ),
    ).toBe(true);
    expect(output.csv).toContain(",1,0.10\n");
    expect(output.csv).toContain(",4,0.20\n");
  });
  it("also proves exact0.10+0.20 with valid Store prices", () => {
    const input = valid();
    input.snapshot.items[0]!.quantity = 1;
    input.snapshot.items[0]!.unitPrice = "0.10";
    input.snapshot.items[0]!.subtotal = "0.10";
    input.snapshot.items[1]!.quantity = 1;
    input.snapshot.items[1]!.unitPrice = "0.20";
    input.snapshot.items[1]!.subtotal = "0.20";
    expect(exportSnapshot(input).summary.revenue).toBe("0.30");
  });
  it("rejects foreign tenant even for excluded VOIDED sales", () => {
    const i = valid();
    i.snapshot.sales[0]!.tenantId = "other";
    i.snapshot.sales[0]!.status = "VOIDED";
    reject(i, "FOREIGN_TENANT");
  });
  it("rejects wrong category tenant", () => {
    const i = valid();
    i.categories.tenantId = "other";
    reject(i, "FOREIGN_TENANT");
  });
  it("requires selected product category mapping", () => {
    const i = valid();
    i.categories.entries = [];
    reject(i, "MISSING_CATEGORY");
  });
  it("rejects duplicate category assignments", () => {
    const i = valid();
    i.categories.entries = [...i.categories.entries, i.categories.entries[0]!];
    reject(i, "INVALID_CATEGORY_MAP");
  });
  it("rejects duplicate source item ID", () => {
    const i = valid();
    i.snapshot.items[1]!.id = i.snapshot.items[0]!.id;
    reject(i, "DUPLICATE_ITEM_ID");
  });
  it("rejects duplicate sale ID", () => {
    const i = valid();
    i.snapshot.sales = [...i.snapshot.sales, i.snapshot.sales[0]!];
    reject(i, "DUPLICATE_SALE_ID");
  });
  it("retains identical CSV projections with distinct source IDs", () => {
    const i = valid();
    i.snapshot.items = [
      i.snapshot.items[0]!,
      { ...i.snapshot.items[0]!, id: "another-item" },
    ];
    i.snapshot.sales[0]!.total = "0.20";
    const o = exportSnapshot(i),
      lines = o.csv.trimEnd().split("\n");
    expect(lines[1]).toBe(lines[2]);
    expect(o.summary.rowCount).toBe(2);
    expect(o.provenance.rows[0]!.itemId).not.toBe(o.provenance.rows[1]!.itemId);
  });
  it("excludes VOIDED snapshot without inventing refund ledger rows", () => {
    const i = valid();
    i.snapshot.sales[0]!.status = "VOIDED";
    const o = exportSnapshot(i);
    expect(o.summary.revenue).toBe("0.00");
    expect(o.summary.rowCount).toBe(0);
    expect(o.provenance.excluded.voidedSaleCount).toBe(1);
  });
  it("rejects unsupported refund semantics", () => {
    const i = valid();
    Object.assign(i.snapshot.sales[0]!, { refundSemantics: "PARTIAL_REFUND" });
    reject(i, "UNSUPPORTED_REFUND");
  });
  it("rejects unknown status", () => {
    const i = valid();
    Object.assign(i.snapshot.sales[0]!, { status: "REFUNDED" });
    reject(i, "UNSUPPORTED_STATUS");
  });
  it("reconciles header to line sums", () => {
    const i = valid();
    i.snapshot.sales[0]!.total = "0.31";
    reject(i, "RECONCILIATION_FAILED");
  });
  it("reconciles unitPrice×quantity to subtotal", () => {
    const i = valid();
    i.snapshot.items[0]!.subtotal = "0.11";
    reject(i, "RECONCILIATION_FAILED");
  });
  it("rejects orphan and missing lines", () => {
    const a = valid();
    a.snapshot.items[0]!.saleId = "missing";
    reject(a, "ORPHAN_ITEM");
    const b = valid();
    b.snapshot.items = [];
    reject(b, "MISSING_ITEMS");
  });
  it("sorts input permutations without locale or mutation", () => {
    const i = valid(),
      before = JSON.stringify(i),
      expected = exportSnapshot(i);
    expect(JSON.stringify(i)).toBe(before);
    i.snapshot.items = [...i.snapshot.items].reverse();
    i.categories.entries = [...i.categories.entries].reverse();
    expect(exportSnapshot(i)).toEqual(expected);
  });
  it("hashes deterministically; explicit exported timestamp only changes provenance", () => {
    const a = valid(),
      result = exportSnapshot(a);
    expect(exportSnapshot(a)).toEqual(result);
    a.policy.exportedAt = "2026-11-03T02:00:00Z";
    const next = exportSnapshot(a);
    expect(next.csvSha256).toBe(result.csvSha256);
    expect(next.provenanceSha256).not.toBe(result.provenanceSha256);
  });
  it("accepts10000 rows but rejects10001 without truncation", () => {
    expect(exportSnapshot(many(10000)).summary.rowCount).toBe(10000);
    reject(many(10001), "TOO_MANY_ROWS");
  });
  it("rejects CSV exceeding2MiB with valid160-character Unicode labels", () => {
    reject(many(4000, "測".repeat(160), "類".repeat(160)), "OUTPUT_TOO_LARGE");
  });
  it("keeps identifiers private and outputs no forbidden personal/finance fields", () => {
    const o = exportSnapshot(valid());
    for (const text of [
      "synthetic-tenant-a",
      "sale-private",
      "item-private",
      "product-private",
      "cashier",
      "unitCost",
      "password",
      "token",
    ])
      expect(o.csv).not.toContain(text);
    expect(Object.keys(o.provenance.rows[0]!)).toEqual([
      "record",
      "saleId",
      "itemId",
      "productId",
    ]);
  });
  it("rejects additional PII/HPP/credential fields instead of echoing them", () => {
    const i = valid();
    Object.assign(i.snapshot.sales[0]!, {
      customerEmail: "PRIVATE_CANARY",
      password: "PRIVATE_CANARY",
    });
    reject(i, "INVALID_SHAPE");
  });
  it.each([
    "NaN",
    "Infinity",
    "-1",
    "1e2",
    "0.001",
    "1000000000000.00",
    "",
    0.12,
  ])("rejects invalid money %s", (value) => {
    const i = valid();
    Object.assign(i.snapshot.items[0]!, { unitPrice: value });
    reject(i, "INVALID_MONEY");
  });
  it("preserves the maximum source decimal exactly", () => {
    const i = many(1);
    i.snapshot.sales[0]!.total = "999999999999.99";
    i.snapshot.items[0]!.unitPrice = "999999999999.99";
    i.snapshot.items[0]!.subtotal = "999999999999.99";
    expect(exportSnapshot(i).summary.revenue).toBe("999999999999.99");
  });
  it.each([
    "2026-02-30T00:00:00Z",
    "2026-11-01T24:00:00Z",
    "2026-11-01T00:00:00",
    "bad",
    "2026-11-01T00:00:00+24:00",
  ])("rejects timestamp %s", (value) => {
    const i = valid();
    i.snapshot.sales[0]!.occurredAt = value;
    reject(i, "INVALID_TIMESTAMP");
  });
  it("keeps microseconds and half-open WIB boundary", () => {
    const i = many(1);
    i.snapshot.sales[0]!.occurredAt = "2026-10-31T16:59:59.999999Z";
    expect(exportSnapshot(i).summary.rowCount).toBe(0);
    i.snapshot.sales[0]!.occurredAt = "2026-10-31T17:00:00.000001Z";
    expect(exportSnapshot(i).csv).toContain("17:00:00.000001Z");
    i.snapshot.sales[0]!.occurredAt = "2026-11-01T17:00:00Z";
    expect(exportSnapshot(i).summary.rowCount).toBe(0);
  });
  it("reconciles raw CSV cents independently without mapper helpers", () => {
    const result = exportSnapshot(valid());
    const rows = result.csv
      .trimEnd()
      .split("\n")
      .slice(1)
      .map((line) => line.split(","));
    const rawCents = rows.reduce((total, row) => {
      const [whole, fraction] = row[4]!.split(".");
      return total + BigInt(whole!) * 100n + BigInt(fraction!);
    }, 0n);
    expect(rawCents).toBe(30n);
    expect(rows.reduce((n, row) => n + BigInt(row[3]!), 0n)).toBe(5n);
  });
  it("handles empty complete source with just the exact CSV header", () => {
    const i = valid();
    i.snapshot.sales = [];
    i.snapshot.items = [];
    const result = exportSnapshot(i);
    expect(result.summary).toEqual({
      saleCount: 0,
      rowCount: 0,
      quantityTotal: "0",
      revenue: "0.00",
    });
    expect(result.csv).toBe(
      "occurred_at,product_name,category,quantity,total\n",
    );
  });
  it("normalizes equivalent UTC offsets and preserves pre-epoch microseconds", () => {
    const a = valid(),
      b = valid();
    b.snapshot.sales[0]!.occurredAt = "2026-11-01T00:00:00+07:00";
    expect(exportSnapshot(a)).toEqual(exportSnapshot(b));
    const c = many(1);
    c.snapshot.sales[0]!.occurredAt = "1969-12-31T23:59:59.999999Z";
    c.policy.fromWib = "1969-12-31";
    c.policy.toExclusiveWib = "1970-01-02";
    expect(exportSnapshot(c).csv).toContain("1969-12-31T23:59:59.999999Z");
  });
  it("rejects incomplete source and invalid period/clock ordering", () => {
    const a = valid();
    Object.assign(a.snapshot, { complete: false });
    reject(a, "INCOMPLETE_SNAPSHOT");
    const b = valid();
    b.policy.toExclusiveWib = b.policy.fromWib;
    reject(b, "INVALID_PERIOD");
    const c = valid();
    c.policy.exportedAt = "2026-01-01T00:00:00Z";
    reject(c, "INVALID_TIMESTAMP");
  });
  it("requires safe integer source quantity", () => {
    const i = valid();
    i.snapshot.items[0]!.quantity = 1.5;
    reject(i, "INVALID_QUANTITY");
  });
  it("quotes comma/quote cells without altering exact values", () => {
    const i = valid();
    i.snapshot.items[0]!.productName = 'Synthetic,"One"';
    expect(exportSnapshot(i).csv).toContain('"Synthetic,""One"""');
  });
  it("does not consult current clock or environment", () => {
    const input = valid();
    vi.spyOn(Date, "now").mockImplementation(() => {
      throw new Error("CLOCK_FORBIDDEN");
    });
    try {
      expect(exportSnapshot(input).summary.revenue).toBe("0.30");
    } finally {
      vi.restoreAllMocks();
    }
  });
});
