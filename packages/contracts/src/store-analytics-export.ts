/** Synthetic-only interchange; not a production permission or authenticity claim. */
export type ExactStoreMoney = string;
export type StoreExportErrorCode =
  | "INVALID_SHAPE"
  | "INVALID_ID"
  | "FOREIGN_TENANT"
  | "INVALID_TIMESTAMP"
  | "INVALID_PERIOD"
  | "INVALID_MONEY"
  | "INVALID_QUANTITY"
  | "INVALID_LABEL"
  | "UNSUPPORTED_POLICY"
  | "UNSUPPORTED_STATUS"
  | "UNSUPPORTED_REFUND"
  | "DUPLICATE_SALE_ID"
  | "DUPLICATE_ITEM_ID"
  | "ORPHAN_ITEM"
  | "MISSING_ITEMS"
  | "MISSING_CATEGORY"
  | "INVALID_CATEGORY_MAP"
  | "RECONCILIATION_FAILED"
  | "INCOMPLETE_SNAPSHOT"
  | "TOO_MANY_ROWS"
  | "OUTPUT_TOO_LARGE";

export interface SyntheticStoreSale {
  id: string;
  tenantId: string;
  status: "COMPLETED" | "VOIDED";
  occurredAt: string;
  total: ExactStoreMoney;
  /** Explicit assertion in synthetic snapshot, not a field claimed in Prisma. */
  refundSemantics: "NONE";
}
export interface SyntheticStoreItem {
  id: string;
  saleId: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: ExactStoreMoney;
  subtotal: ExactStoreMoney;
}
export interface SyntheticStoreSnapshot {
  version: "synthetic-store-snapshot-v1";
  source: "STORE_SYNTHETIC_FIXTURE";
  snapshotAt: string;
  complete: true;
  sales: readonly SyntheticStoreSale[];
  items: readonly SyntheticStoreItem[];
}
export interface SyntheticCategoryMapping {
  version: string;
  tenantId: string;
  policy: "EXPLICIT_SYNTHETIC_MAPPING";
  entries: readonly { productId: string; category: string }[];
}
export interface StoreExportPolicy {
  version: "store-completed-lines-v1";
  currency: "IDR";
  exportedAt: string;
  fromWib: string;
  toExclusiveWib: string;
}
export interface StoreExportInput {
  snapshot: SyntheticStoreSnapshot;
  expectedTenantId: string;
  categories: SyntheticCategoryMapping;
  policy: StoreExportPolicy;
}
export interface StoreExportSummary {
  saleCount: number;
  rowCount: number;
  quantityTotal: string;
  revenue: ExactStoreMoney;
}
/** Private: never append these source identifiers to public CSV columns. */
export interface StoreExportProvenance {
  contract: "store-completed-lines-v1";
  source: "STORE_SYNTHETIC_FIXTURE";
  tenantId: string;
  snapshotAt: string;
  exportedAt: string;
  period: { fromWib: string; toExclusiveWib: string; timezone: "Asia/Jakarta" };
  currency: "IDR";
  statusPolicy: "CURRENT_COMPLETED_SNAPSHOT_NOT_EVENT_LEDGER";
  categoryPolicy: "EXPLICIT_SYNTHETIC_MAPPING";
  categoryVersion: string;
  categoryMapSha256: string;
  sourceSnapshotSha256: string;
  csvSha256: string;
  complete: true;
  summary: StoreExportSummary;
  excluded: { voidedSaleCount: number; outsideWindowSaleCount: number };
  rows: readonly {
    record: number;
    saleId: string;
    itemId: string;
    productId: string;
  }[];
}
export interface StoreExportResult {
  csv: string;
  csvBytes: number;
  csvSha256: string;
  provenance: StoreExportProvenance;
  provenanceJson: string;
  provenanceSha256: string;
  summary: StoreExportSummary;
}
