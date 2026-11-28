import { describe, expect, it } from "vitest";
import { calculateCateringFee, cateringOutstanding, wholeRupiah } from "./catering-money.js";

describe("Catering fee accounting", () => {
  it("separates vendor service value from cooperative fee using exact arithmetic", () => {
    expect(calculateCateringFee(4, 25000, 1000)).toEqual({ serviceValue: 100000, feeAmount: 10000 });
    expect(calculateCateringFee(4, 25000, 0)).toEqual({ serviceValue: 100000, feeAmount: 0 });
    expect(calculateCateringFee(4, 25000, 10000).feeAmount).toBe(100000);
  });
  it("does not invent rounding or multiply the number of calendar days", () => {
    expect(() => calculateCateringFee(1, 101, 500)).toThrow(/pecahan Rupiah/);
    expect(calculateCateringFee(2, 101, 5000).feeAmount).toBe(101);
  });
  it.each([[0, 10000, 1000], [-1, 10000, 1000], [1.1, 10000, 1000], [1, 0, 1000], [1, 10000, 10001], [1, 10000, -1]])("rejects invalid terms %j", (participants, price, bps) => {
    expect(() => calculateCateringFee(participants, price, bps)).toThrow();
  });
  it("rejects fractional, negative and overflowing Rupiah", () => {
    for (const value of [1.5, -1, Infinity, NaN, 100_000_000_000_000]) expect(() => wholeRupiah(value)).toThrow();
    expect(() => calculateCateringFee(2, 99_999_999_999_999, 1000)).toThrow();
  });
  it("reconciles partial fee receipts without counting gross consumer payments as income", () => {
    expect(cateringOutstanding(10000, [{ amount: 3000 }, { amount: 2000 }])).toEqual({ received: 5000, outstanding: 5000 });
    expect(() => cateringOutstanding(10000, [{ amount: 10001 }])).toThrow(/melebihi fee/);
  });
});
