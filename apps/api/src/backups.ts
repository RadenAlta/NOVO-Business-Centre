import {Router,type Request,type Response,type NextFunction} from "express";
import {Prisma} from "@prisma/client";
import {z} from "zod";
import {prisma} from "./db.js";
import {asyncRoute,HttpError} from "./lib.js";
import type {AuthenticatedRequest,AuthContext} from "./types.js";
import {BackupEngine,type BackupSource,type BackupReceipt} from "./backup-engine.js";

export type BackupRuntime={operatorUserId?:string;controlTenantId?:string;engine?:BackupEngine;source?:BackupSource};
const receiptSchema=z.strictObject({manifestKey:z.string().uuid(),manifestSha256:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.string().regex(/^\d+$/),attachmentCount:z.number().int().nonnegative(),schemaSha256:z.string().regex(/^[a-f0-9]{64}$/),postgresMajor:z.number().int()});
const publicReceipt=(value:unknown)=>{const parsed=receiptSchema.safeParse(value);if(!parsed.success)return null;const {manifestKey:_,...safe}=parsed.data;return safe;};
const publicJob=(job:{id:string;reference:string;status:string;receipt:unknown;integrity:string;errorCode:string|null;createdAt:Date;startedAt:Date|null;completedAt:Date|null;verifiedAt:Date|null})=>({...job,receipt:publicReceipt(job.receipt)});
const unavailable=()=>new HttpError(503,"BACKUP_NOT_CONFIGURED","Provider backup konsisten dan storage privat belum diaktifkan. Tidak ada backup database yang dijalankan.");
export function createBackupsRouter(runtime:BackupRuntime={}){
 const router=Router();
 function actor(req:unknown){const auth=(req as AuthenticatedRequest).auth;if(!auth)throw new HttpError(401,"UNAUTHENTICATED","Silakan masuk.");if(auth.role!=="SUPER_ADMIN")throw new HttpError(403,"FORBIDDEN","Backup sistem hanya untuk administrator infrastruktur yang ditunjuk.");return auth;}
 function bound(req:unknown){const a=actor(req);if(!runtime.operatorUserId||!runtime.controlTenantId)throw unavailable();if(a.id!==runtime.operatorUserId||a.tenantId!==runtime.controlTenantId)throw new HttpError(403,"FORBIDDEN","Operator atau tenant kontrol tidak sesuai.");return a;}
 const audit=(a:AuthContext,id:string,action:string,after:Prisma.InputJsonValue)=>({tenantId:a.tenantId,actorId:a.id,entityType:"BackupJob",entityId:id,action,after});
 async function load(a:AuthContext,id:string){const job=await prisma.backupJob.findFirst({where:{id,tenantId:a.tenantId}});if(!job)throw new HttpError(404,"NOT_FOUND","Backup tidak ditemukan.");return job;}
 router.get("/capabilities",asyncRoute(async(req,res)=>{const a=actor(req),operatorBound=a.id===runtime.operatorUserId&&a.tenantId===runtime.controlTenantId;res.json({operatorBound,backupEnabled:operatorBound&&!!runtime.engine&&!!runtime.source,restoreEnabled:false,status:operatorBound&&runtime.engine&&runtime.source?"READY":"BLOCKED",reason:"Restore nyata memerlukan otorisasi dan provider target terpisah. Provider backup produksi belum divalidasi.",retention:"TBD — tidak ada penghapusan otomatis"});}));
 router.get("/",asyncRoute(async(req,res)=>{const a=bound(req);const jobs=await prisma.backupJob.findMany({where:{tenantId:a.tenantId},orderBy:[{createdAt:"desc"},{id:"desc"}],take:50});res.json({items:jobs.map(publicJob),limit:50});}));
 router.get("/:id/history",asyncRoute(async(req,res)=>{const a=bound(req),id=z.string().uuid().parse(req.params.id);await load(a,id);const events=await prisma.auditLog.findMany({where:{tenantId:a.tenantId,entityType:"BackupJob",entityId:id},select:{id:true,action:true,createdAt:true},orderBy:[{createdAt:"desc"},{id:"desc"}],take:100});res.json({items:events});}));
 router.post("/",asyncRoute(async(req,res)=>{
  const a=bound(req),input=z.strictObject({reference:z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9_-]+$/),includeAttachments:z.literal(true)}).parse(req.body);
  if(!runtime.engine||!runtime.source)throw unavailable();
  let job;
  try{job=await prisma.$transaction(async tx=>{const row=await tx.backupJob.create({data:{tenantId:a.tenantId,requestedById:a.id,reference:input.reference,status:"RUNNING",startedAt:new Date()}});await tx.auditLog.create({data:audit(a,row.id,"backup_start",{status:"RUNNING"})});return row;});}
  catch(error){if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==="P2002")throw new HttpError(409,"BACKUP_BUSY_OR_DUPLICATE","Referensi sudah digunakan atau backup lain masih aktif.");throw error;}
  try{
   const receipt:BackupReceipt=await runtime.engine.create(job.id,runtime.source);
   const completed=await prisma.$transaction(async tx=>{const row=await tx.backupJob.update({where:{id:job.id},data:{status:"COMPLETED",integrity:"VALID",receipt:receipt as unknown as Prisma.InputJsonValue,completedAt:new Date(),verifiedAt:new Date()}});await tx.auditLog.create({data:audit(a,row.id,"backup_complete",{status:"COMPLETED",manifestSha256:receipt.manifestSha256})});return row;});
   res.status(201).json(publicJob(completed));
  }catch{
   // Never persist/log raw provider messages: these may contain connection strings or paths.
   await prisma.$transaction(async tx=>{await tx.backupJob.update({where:{id:job.id},data:{status:"FAILED",errorCode:"BACKUP_FAILED",completedAt:new Date()}});await tx.auditLog.create({data:audit(a,job.id,"backup_failed",{status:"FAILED",errorCode:"BACKUP_FAILED"})});});
   throw new HttpError(503,"BACKUP_FAILED","Backup tidak lengkap. Arsip parsial tetap privat dan memerlukan pemeriksaan operator.");
  }
 }));
 router.post("/:id/verify",asyncRoute(async(req,res)=>{const a=bound(req),job=await load(a,z.string().uuid().parse(req.params.id));if(!runtime.engine)throw unavailable();if(job.status!=="COMPLETED")throw new HttpError(409,"BACKUP_INCOMPLETE","Backup belum lengkap.");let valid=false;try{await runtime.engine.verify(job.id,receiptSchema.parse(job.receipt));valid=true;}catch{/* sanitized below */}
  await prisma.$transaction(async tx=>{await tx.backupJob.update({where:{id:job.id},data:{integrity:valid?"VALID":"INVALID",verifiedAt:new Date()}});await tx.auditLog.create({data:audit(a,job.id,"backup_verify",{integrity:valid?"VALID":"INVALID"})});});
  if(!valid)throw new HttpError(409,"BACKUP_INTEGRITY","Integritas backup gagal. Restore ditolak.");res.json({integrity:"VALID"});
 }));
 router.post("/:id/restore-preflight",asyncRoute(async(req,res)=>{const a=bound(req),job=await load(a,z.string().uuid().parse(req.params.id));z.strictObject({confirmReview:z.literal(true)}).parse(req.body);
  await prisma.auditLog.create({data:audit(a,job.id,"restore_preflight_blocked",{status:"BLOCKED",reason:"NO_AUTHORIZED_TARGET"})});
  res.status(409).json({error:{code:"RESTORE_BLOCKED",message:"Tidak ada target restore yang diotorisasi. Tidak ada perubahan database."},status:"BLOCKED",integrity:job.integrity,restoreEnabled:false});
 }));
 // No real restore/download/delete route. Posted URLs, credentials or enable flags cannot activate it.
 router.use((error:unknown,_req:Request,res:Response,next:NextFunction)=>{
  if(error instanceof Prisma.PrismaClientKnownRequestError&&["P2021","P2022"].includes(error.code)){res.status(503).json({error:{code:"BACKUP_NOT_READY",message:"Katalog backup belum tersedia. Verifikasi migration dan provider bersama operator."}});return;}
  next(error);
 });
 return router;
}
export const backupsRouter=createBackupsRouter();
