import {HttpError} from "./lib.js";
import {amountText,ledgerCents} from "./funding-money.js";
import {Prisma} from "@prisma/client";
export function wibReportRange(from:string,to:string){
 const parse=(s:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||s.startsWith("0000"))throw new HttpError(400,"INVALID_REPORT_PERIOD","Gunakan tanggal YYYY-MM-DD.");const d=new Date(s+"T00:00:00+07:00");if(!Number.isFinite(d.getTime())||new Date(d.getTime()+7*3600000).toISOString().slice(0,10)!==s)throw new HttpError(400,"INVALID_REPORT_PERIOD","Tanggal kalender tidak valid.");return d;};
 const start=parse(from),end=parse(to);if(start>=end||end.getTime()-start.getTime()>366*86400000)throw new HttpError(400,"INVALID_REPORT_PERIOD","Pilih periode berurutan maksimal 366 hari; tanggal akhir tidak termasuk.");return {from:start,to:end};
}
export function reportMoney(value:unknown):string|null{if(value===null||value===undefined)return null;const s=value instanceof Prisma.Decimal?value.toFixed(2):String(value);const negative=s.startsWith("-");return amountText((negative?-1n:1n)*ledgerCents(negative?s.slice(1):s));}
export function reportCount(value:unknown):string{const s=value instanceof Prisma.Decimal&&value.isInteger()?value.toFixed(0):String(value);if(!/^-?\d+$/.test(s))throw new HttpError(409,"REPORT_INVALID_COUNT","Agregat jumlah tidak valid.");return BigInt(s).toString();}
export function reportPageTotal(value:unknown):number{const n=BigInt(reportCount(value));if(n<0n||n>BigInt(Number.MAX_SAFE_INTEGER))throw new HttpError(409,"REPORT_LIMIT","Jumlah baris di luar batas pagination.");return Number(n);}

/** Cross-check independent SQL components in integer cents, without confusing flows with positions. */
export function assertReportArithmetic(unit:string,values:Record<string,string|null>){
 const n=(key:string)=>{const v=values[key]!;const neg=v.startsWith("-");return (neg?-1n:1n)*ledgerCents(neg?v.slice(1):v);};
 const check=(keys:string[],fn:()=>boolean)=>{if(keys.every(k=>values[k]!==null&&values[k]!==undefined)&&!fn())throw new HttpError(409,"REPORT_RECONCILIATION_REQUIRED","Agregat laporan tidak dapat direkonsiliasi. Periksa sumber transaksi.");};
 if(unit==="STORE"){
 check(["sales_net","hpp_net","margin_net"],()=>n("sales_net")-n("hpp_net")===n("margin_net"));
 check(["stock_open","stock_flow","stock_close"],()=>n("stock_open")+n("stock_flow")===n("stock_close"));
 check(["cash","transfer","qris","card","tender_net"],()=>n("cash")+n("transfer")+n("qris")+n("card")===n("tender_net"));
 }
 if(unit==="ACTIVITY")check(["activities","inventory","sales","service","administration"],()=>n("activities")===n("inventory")+n("sales")+n("service")+n("administration"));
 if(unit==="FUNDING"){
 check(["opening","period_net","closing"],()=>n("opening")+n("period_net")===n("closing"));
 check(["credits","debits","period_net"],()=>n("credits")-n("debits")===n("period_net"));
 }
 const income=unit==="CATERING"?"fee_billed":unit==="FINANCING"?"selling_price":"billed",received=unit==="CATERING"?"fee_received":unit==="FINANCING"?"received":"verified_net";
 if(["CATERING","FINANCING","SHUTTLE"].includes(unit))check(["opening",income,received,"outstanding"],()=>n("opening")+n(income)-n(received)===n("outstanding"));
 if(unit==="FINANCING")check(["selling_price","actual_hpp","gross_margin"],()=>n("selling_price")-n("actual_hpp")===n("gross_margin"));
}
