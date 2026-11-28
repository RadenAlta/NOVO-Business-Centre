import { HttpError } from "./lib.js";

export const CATERING_MONEY_MAX = 99_999_999_999_999;
export function wholeRupiah(value: { toString(): string } | number | bigint): bigint {
  const text = value.toString();
  if (!/^\d+$/.test(text)) throw new HttpError(422, "INVALID_CATERING_MONEY", "Nilai harus berupa Rupiah bulat nonnegatif.");
  const n = BigInt(text);
  if (n > BigInt(CATERING_MONEY_MAX)) throw new HttpError(422, "CATERING_MONEY_LIMIT", "Nominal melampaui batas transaksi.");
  return n;
}
export function calculateCateringFee(participants: number, price: { toString(): string } | number, feeBps: number) {
  if (!Number.isSafeInteger(participants) || participants < 1 || !Number.isInteger(feeBps) || feeBps < 0 || feeBps > 10000) throw new HttpError(400, "INVALID_CATERING_TERMS", "Peserta aktif dan persentase fee harus valid.");
  const unitPrice = wholeRupiah(price);
  if (!unitPrice) throw new HttpError(400, "INVALID_CATERING_TERMS", "Harga layanan harus positif.");
  const gross = BigInt(participants) * unitPrice, numerator = gross * BigInt(feeBps);
  if (numerator % 10000n) throw new HttpError(422, "FEE_REQUIRES_ROUNDING_POLICY", "Fee menghasilkan pecahan Rupiah. Sesuaikan persyaratan atau minta keputusan kebijakan pembulatan; sistem tidak membulatkan otomatis.");
  return { serviceValue: Number(wholeRupiah(gross)), feeAmount: Number(wholeRupiah(numerator / 10000n)) };
}
export function cateringOutstanding(fee: { toString(): string } | number, payments: { amount: { toString(): string } | number }[]) {
  const due = wholeRupiah(fee), received = payments.reduce((sum, payment) => sum + wholeRupiah(payment.amount), 0n);
  if (received > due) throw new HttpError(409, "CATERING_RECONCILIATION_MISMATCH", "Pembayaran melebihi fee. Periksa riwayat sebelum melanjutkan.");
  return { received: Number(received), outstanding: Number(due - received) };
}
