import {Prisma} from "@prisma/client";
import {Router,type Request,type Response,type NextFunction} from "express";
import {z} from "zod";
import {reportUnits,canReadReport,type CoreReport,type ReportMetric} from "@novo/contracts/reporting";
import {prisma} from "./db.js";
import {asyncRoute,HttpError} from "./lib.js";
import type {AuthenticatedRequest} from "./types.js";
import {reportingDefinition} from "./reporting-queries.js";
import {wibReportRange,reportMoney,reportCount,reportPageTotal,assertReportArithmetic} from "./reporting-values.js";
const filter=z.strictObject({from:z.string(),to:z.string(),page:z.coerce.number().int().min(1).max(10000).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25)});
type RawEvent={id:string;reference:string;at:Date;event:string;amount:Prisma.Decimal|null;cost:Prisma.Decimal|null;quantity:Prisma.Decimal|null;method:string|null;detail:string|null};
export const reportingRouter=Router();
reportingRouter.get("/:unit",asyncRoute(async(req,res)=>{
 const unit=z.enum(reportUnits).parse(req.params.unit),actor=(req as AuthenticatedRequest).auth;
 if(!actor)throw new HttpError(401,"UNAUTHENTICATED","Silakan masuk.");
 if(!canReadReport(actor.role,unit))throw new HttpError(403,"FORBIDDEN","Peran Anda tidak memiliki akses laporan unit ini.");
 const input=filter.parse(req.query),range=wibReportRange(input.from,input.to),definition=reportingDefinition(unit,actor.tenantId,range.from,range.to);
 const prefix=Prisma.sql`WITH ${definition.cte}, selected AS (SELECT * FROM events WHERE at>=${range.from}::timestamptz AND at<${range.to}::timestamptz)`;
 const result=await prisma.$transaction(async tx=>{
  await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  const [summary]=await tx.$queryRaw<Record<string,unknown>[]>(Prisma.sql`${prefix} ${definition.summary}`);
  const [count]=await tx.$queryRaw<{total:bigint}[]>(Prisma.sql`${prefix} SELECT count(*) AS total FROM selected`);
  const events=await tx.$queryRaw<RawEvent[]>(Prisma.sql`${prefix} SELECT id,reference,at,event,amount,cost,quantity,method,detail FROM selected ORDER BY at DESC,id DESC LIMIT ${input.pageSize} OFFSET ${(input.page-1)*input.pageSize}`);
  if(!summary||!count)throw new HttpError(503,"REPORT_INCOMPLETE","Data agregat tidak lengkap. Laporan tidak ditampilkan sebagai nol.");
  for(const m of definition.metrics)if(!(m.key in summary))throw new HttpError(503,"REPORT_INCOMPLETE","Agregat laporan tidak lengkap.");
  const metrics:ReportMetric[]=definition.metrics.map(m=>({...m,value:m.kind==="MONEY"?reportMoney(summary[m.key]):summary[m.key]===null||summary[m.key]===undefined?null:reportCount(summary[m.key])}));
  // Missing historical event timestamps make these financial positions unknowable, not zero.
  if(unit==="SHUTTLE"&&(BigInt(reportCount(summary.missing_void_time))>0n||BigInt(reportCount(summary.missing_reversal_time))>0n))for(const m of metrics)if(["opening","billed","verified_net","outstanding"].includes(m.key))m.value=null;
  if(unit==="STORE"&&BigInt(reportCount(summary.missing_void_time))>0n)for(const m of metrics)if(["sales_net","hpp_net","margin_net","tender_net","cash","transfer","qris","card"].includes(m.key))m.value=null;
  assertReportArithmetic(unit,Object.fromEntries(metrics.map(m=>[m.key,m.value])));
  const flagged=definition.flags.some(key=>summary[key]!==undefined&&summary[key]!==null&&BigInt(reportCount(summary[key]))!==0n);
  return {metrics,total:reportPageTotal(count.total),reconciliation:flagged?"REVIEW" as const:"NO_FLAGS" as const,rows:events.map(e=>({id:e.id,reference:e.reference,occurredAt:e.at.toISOString(),event:e.event,amount:reportMoney(e.amount),cost:reportMoney(e.cost),quantity:e.quantity===null?null:reportCount(e.quantity),method:e.method,detail:e.detail}))};
 },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
 const response:CoreReport={...result,unit,from:range.from.toISOString(),to:range.to.toISOString(),timezone:"Asia/Jakarta",generatedAt:new Date().toISOString(),consistency:"READ_ONLY_REPEATABLE_READ",page:input.page,pageSize:input.pageSize,notes:definition.notes};
 res.json(response);
}));
reportingRouter.use((error:unknown,_req:Request,res:Response,next:NextFunction)=>{if(error instanceof Prisma.PrismaClientKnownRequestError&&["P2021","P2022","P2010"].includes(error.code)){
 // Raw SQL uses P2010. Only undefined table/column are availability errors, not all SQL failures.
 const missing=error.code!=="P2010"||["42P01","42703"].includes(String(error.meta?.code));
 if(missing){res.status(503).json({error:{code:"REPORT_NOT_READY",message:"Struktur laporan unit ini belum tersedia di server. Hubungi pengelola."}});return;}
 }next(error);});
