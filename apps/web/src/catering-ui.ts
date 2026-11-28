import { ApiError } from "./api";
import type { CateringInvoice } from "@novo/contracts/catering";

export function feePercentToBps(value: string): number {
  if (!/^(?:\d{1,2}|100)(?:\.\d{1,2})?$/.test(value)) throw new CateringInputError("Masukkan persentase 0–100 dengan maksimal dua angka desimal.");
  const [whole = "0", decimal = ""] = value.split(".");
  const bps = Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
  if (bps > 10000) throw new CateringInputError("Persentase fee tidak boleh melebihi 100%.");
  return bps;
}
export class CateringInputError extends Error {}
export function cateringError(cause: unknown): string {
  if (cause instanceof ApiError || cause instanceof CateringInputError) return cause.message;
  return "Catering belum dapat diproses. Periksa koneksi dan riwayat sebelum mengulangi transaksi.";
}
export function feeBalance(invoice: CateringInvoice) {
  const paid = invoice.payments.reduce((sum, payment) => sum + payment.amount, 0);
  if (!Number.isSafeInteger(paid) || paid < 0 || paid > invoice.feeAmount) throw new CateringInputError("Riwayat pembayaran tidak konsisten. Minta pengelola memeriksa rekonsiliasi.");
  return { paid, outstanding: invoice.feeAmount - paid };
}
