import { HttpError } from "./lib.js";
// Existing ledger has two decimal places. Preserve historical cents; new postings are whole Rupiah.
export const FUNDING_MAX = 999_999_999_999;
export function ledgerCents(value: unknown): bigint {
  const text = String(value);
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new HttpError(409, "FUNDING_INVALID_LEDGER", "Nominal ledger tidak valid; rekonsiliasi diperlukan.");
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function amountText(cents: bigint): string {
  const negative = cents < 0n; const n = negative ? -cents : cents;
  return `${negative ? "-" : ""}${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
}
export function ledgerBalance(rows: { direction: string; amount: unknown }[]): bigint {
  return rows.reduce((sum, row) => {
    if (row.direction !== "CREDIT" && row.direction !== "DEBIT") throw new HttpError(409, "FUNDING_INVALID_LEDGER", "Arah ledger tidak valid.");
    return sum + (row.direction === "CREDIT" ? 1n : -1n) * ledgerCents(row.amount);
  }, 0n);
}
