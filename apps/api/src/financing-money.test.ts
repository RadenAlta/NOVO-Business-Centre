import {describe,it,expect} from "vitest";
import {exactRupiah,itemTotal,receivableTotals} from "./financing-money.js";
describe("Financing exact arithmetic",()=>{
it("uses item quantity times actual unit cost exactly",()=>expect(itemTotal([{quantity:3,unitCost:100001},{quantity:2,unitCost:200003}])).toBe(700009n));
it("accepts whole historical Decimal string only",()=>expect(exactRupiah("100.00")).toBe(100n));
it.each(["0.01","NaN","-1","1e3","9999999999999"])("rejects invalid/over-limit nominal %s",v=>expect(()=>exactRupiah(v)).toThrow());
it("reconciles partial payments and reversal",()=>expect(receivableTotals("1000",[{amount:500,reversalOfId:null},{amount:100,reversalOfId:null},{amount:100,reversalOfId:"original"}])).toEqual({paid:500n,outstanding:500n}));
it("rejects overpaid or negative net history",()=>{expect(()=>receivableTotals(100,[{amount:101,reversalOfId:null}])).toThrow();expect(()=>receivableTotals(100,[{amount:1,reversalOfId:"original"}])).toThrow();});
it("rejects overflow or invalid procurement quantity",()=>{expect(()=>itemTotal([{quantity:2,unitCost:999999999999}])).toThrow();expect(()=>itemTotal([{quantity:0,unitCost:1}])).toThrow();});
});
