import {Prisma} from "@prisma/client";
import {describe,it,expect} from "vitest";
import {wibReportRange,reportMoney,reportCount,reportPageTotal,assertReportArithmetic} from "./reporting-values.js";
describe("Reporting periods and exact financial rollforwards",()=>{
it("uses local midnight WIB independently of machine timezone",()=>{const r=wibReportRange("2026-11-01","2026-12-01");expect(r.from.toISOString()).toBe("2026-10-31T17:00:00.000Z");expect(r.to.toISOString()).toBe("2026-11-30T17:00:00.000Z");});
it("accepts leap day and rejects calendar rollover",()=>{expect(()=>wibReportRange("2024-02-29","2024-03-01")).not.toThrow();expect(()=>wibReportRange("2026-02-29","2026-03-01")).toThrow();});
it.each([["2026-12-01","2026-11-01"],["2026-01-01","2026-01-01"],["2024-01-01","2026-01-01"],["invalid","2026-12-01"]])("rejects invalid %s to %s",(a,b)=>expect(()=>wibReportRange(a,b)).toThrow());
it("keeps signed cents and aggregate money beyond Number precision exact",()=>{expect(reportMoney(new Prisma.Decimal("9999999999999999.99"))).toBe("9999999999999999.99");expect(reportMoney("-0.05")).toBe("-0.05");expect(reportMoney(null)).toBeNull();});
it("does not round corrupt financial amounts",()=>expect(()=>reportMoney("1.001")).toThrow());
it("preserves big counts but bounds pagination safely",()=>{expect(reportCount(new Prisma.Decimal("1000000000000000000000"))).toBe("1000000000000000000000");expect(reportPageTotal(25n)).toBe(25);expect(()=>reportPageTotal(9007199254740992n)).toThrow();expect(()=>reportCount("1.5")).toThrow();});
it("preserves funding cents through credit/debit/reversal rollforward",()=>expect(()=>assertReportArithmetic("FUNDING",{opening:"100.10",credits:"20.20",debits:"5.05",period_net:"15.15",closing:"115.25"})).not.toThrow());
it("does not equate period receipts to lifetime outstanding",()=>expect(()=>assertReportArithmetic("FINANCING",{opening:"1000",selling_price:"500",received:"200",outstanding:"1300",actual_hpp:"300",gross_margin:"200"})).not.toThrow());
it("cross-period reversal restores liability rather than rewriting earlier receipts",()=>expect(()=>assertReportArithmetic("FINANCING",{opening:"0",selling_price:"0",received:"-100",outstanding:"100",actual_hpp:"0",gross_margin:"0"})).not.toThrow());
it("void of an older Store sale creates signed period margin",()=>expect(()=>assertReportArithmetic("STORE",{sales_net:"-100",hpp_net:"-70",margin_net:"-30",stock_open:"10",stock_flow:"1",stock_close:"11",tender_net:"-100",cash:"-100",transfer:"0",qris:"0",card:"0"})).not.toThrow());
it("does not substitute zero for unknown HPP",()=>expect(()=>assertReportArithmetic("STORE",{sales_net:"100",hpp_net:null,margin_net:null})).not.toThrow());
it("detects inconsistent activity category totals",()=>expect(()=>assertReportArithmetic("ACTIVITY",{activities:"2",inventory:"1",sales:"0",service:"0",administration:"0"})).toThrow());
});
