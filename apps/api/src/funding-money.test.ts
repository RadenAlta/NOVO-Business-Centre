import {describe,it,expect} from "vitest";
import {amountText,ledgerBalance,ledgerCents} from "./funding-money.js";
describe("Funding exact money",()=>{
it("preserves historical cents while reconciling exact balances",()=>{expect(ledgerBalance([{direction:"CREDIT",amount:"0.10"},{direction:"CREDIT",amount:"0.20"},{direction:"DEBIT",amount:"0.05"}])).toBe(25n);expect(amountText(25n)).toBe("0.25");});
it("keeps large sums exact without number conversion",()=>expect(amountText(ledgerBalance([{direction:"CREDIT",amount:"999999999999.99"},{direction:"CREDIT",amount:"999999999999.99"}]))).toBe("1999999999999.98"));
it.each(["NaN","Infinity","-1","1.001","1e3",""])("rejects corrupt ledger amount %s",n=>expect(()=>ledgerCents(n)).toThrow());
it("retains negative diagnostic balance rather than returning zero",()=>expect(amountText(ledgerBalance([{direction:"DEBIT",amount:"10.25"}]))).toBe("-10.25"));
it("rejects invalid ledger direction",()=>expect(()=>ledgerBalance([{direction:"UNKNOWN",amount:"1"}])).toThrow());
});
