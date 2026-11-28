import {Prisma} from "@prisma/client";
import {Router,type Request,type Response,type NextFunction} from "express";
import multer from "multer";
import {z} from "zod";
import {attachmentTargets,attachmentRoles,MAX_ATTACHMENT_BYTES,type AttachmentTarget} from "@novo/contracts/attachments";
import {prisma} from "./db.js";
import {asyncRoute,HttpError} from "./lib.js";
import {id} from "./validation.js";
import type {AuthenticatedRequest} from "./types.js";
import {authorizeAttachmentTarget,attachmentPublic,knownAttachmentTarget} from "./attachment-policy.js";
import {attachmentStorage} from "./attachment-proof.js";
import {type AttachmentStorage,type StoredFile} from "./attachment-storage.js";
const target=z.strictObject({entityType:z.enum(attachmentTargets),entityId:id});
const uploadTarget=target.extend({sourceRevision:z.coerce.number().int().min(0).optional()});
const paging=z.strictObject({page:z.coerce.number().int().min(1).max(10000).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25)});
const actor=(req:Request)=>{const a=(req as AuthenticatedRequest).auth;if(!a)throw new HttpError(401,"UNAUTHENTICATED","Silakan masuk.");return a;};
export function createAttachmentsRouter(storage:AttachmentStorage=attachmentStorage){const router=Router();
 const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_ATTACHMENT_BYTES,files:1,fields:3,parts:4,fieldSize:200},fileFilter:(_req,file,cb)=>{if(!["application/pdf","image/jpeg","image/png","image/webp","application/octet-stream"].includes(file.mimetype))return cb(new HttpError(400,"INVALID_FILE_SIGNATURE","Unggah PDF/JPEG/PNG/WEBP.") as Error);cb(null,true);}});
 router.use((req,res,next)=>{try{actor(req);res.setHeader("Cache-Control","private, no-store");next();}catch(e){next(e);}});
 router.post("/",(req,_res,next)=>{const a=actor(req);if(!attachmentTargets.some(t=>(attachmentRoles[t].upload as readonly string[]).includes(a.role)))return next(new HttpError(403,"FORBIDDEN","Peran Anda tidak dapat mengunggah dokumen."));next();},upload.single("file"),asyncRoute(async(req,res)=>{
  const a=actor(req),{sourceRevision,...input}=uploadTarget.parse(req.body);if(!req.file)throw new HttpError(400,"FILE_REQUIRED","Pilih satu PDF/JPEG/PNG/WEBP maksimal 5 MiB.");
  const checkRevision=(context:{revision:number|null})=>{if(["FinancingCost","FinancingBAST"].includes(input.entityType)){if(sourceRevision===undefined)throw new HttpError(400,"ATTACHMENT_REVISION_REQUIRED","Versi snapshot biaya/BAST wajib disertakan.");if(context.revision!==sourceRevision)throw new HttpError(409,"ATTACHMENT_TARGET_CHANGED","Snapshot target telah berubah. Muat ulang dan pilih bukti yang sesuai sebelum mengunggah.");}};
  checkRevision(await authorizeAttachmentTarget(prisma,a,input.entityType,input.entityId,"upload"));
  const file=await storage.put(req.file.buffer,req.file.originalname,req.file.mimetype);let callbackFailed=false;
  try{
   const row=await prisma.$transaction(async tx=>{try{const context=await authorizeAttachmentTarget(tx,a,input.entityType,input.entityId,"upload");checkRevision(context);const record=await tx.attachment.create({data:{tenantId:a.tenantId,uploadedById:a.id,...input,...file}});await tx.auditLog.create({data:{tenantId:a.tenantId,actorId:a.id,entityType:"Attachment",entityId:record.id,action:"upload",after:{...input,sha256:file.sha256,snapshotFingerprint:context.fingerprint,sourceRevision:context.revision}}});return record;}catch(error){callbackFailed=true;throw error;}},{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
   // Do not delete the blob if post-commit response/projection fails: its metadata may already be committed.
   const context=await authorizeAttachmentTarget(prisma,a,input.entityType,input.entityId,"read");res.status(201).json(await attachmentPublic(prisma,a,row,context));
  }catch(error){
   if(callbackFailed||(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==="P2034")){try{await storage.remove(file);}catch{throw new HttpError(503,"ATTACHMENT_CLEANUP_FAILED","Upload dibatalkan; berkas privat perlu diperiksa pengelola.");}throw error;}
   throw new HttpError(503,"ATTACHMENT_COMMIT_UNCERTAIN","Status penyimpanan belum dapat dipastikan. Periksa daftar sebelum mengunggah ulang; berkas privat dipertahankan.");
  }
 }));
 router.get("/",asyncRoute(async(req,res)=>{const a=actor(req),input=target.extend(paging.shape).parse(req.query);res.json(await prisma.$transaction(async tx=>{const context=await authorizeAttachmentTarget(tx,a,input.entityType,input.entityId,"read"),where={tenantId:a.tenantId,entityType:input.entityType,entityId:input.entityId};const records=await tx.attachment.findMany({where,orderBy:[{createdAt:"desc"},{id:"desc"}],skip:(input.page-1)*input.pageSize,take:input.pageSize});return {data:await Promise.all(records.map(r=>attachmentPublic(tx,a,r,context))),total:await tx.attachment.count({where}),page:input.page,pageSize:input.pageSize};},{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead}));}));
 const load=async(req:Request)=>{const a=actor(req),row=await prisma.attachment.findFirst({where:{id:id.parse(req.params.id),tenantId:a.tenantId}});if(!row)throw new HttpError(404,"NOT_FOUND","Dokumen tidak ditemukan pada workspace ini.");const entityType=knownAttachmentTarget(row.entityType),context=await authorizeAttachmentTarget(prisma,a,entityType,row.entityId,"read");return {a,row,context};};
 router.get("/:id",asyncRoute(async(req,res)=>{const {a,row,context}=await load(req);res.json(await attachmentPublic(prisma,a,row,context));}));
 router.get("/:id/history",asyncRoute(async(req,res)=>{const {a,row}=await load(req),{page,pageSize}=paging.parse(req.query),where={tenantId:a.tenantId,entityType:"Attachment",entityId:row.id};const [data,total]=await prisma.$transaction([prisma.auditLog.findMany({where,select:{id:true,action:true,createdAt:true,actor:{select:{id:true,name:true}}},orderBy:[{createdAt:"desc"},{id:"desc"}],skip:(page-1)*pageSize,take:pageSize}),prisma.auditLog.count({where})]);res.json({data,total,page,pageSize});}));
 router.get("/:id/download",asyncRoute(async(req,res)=>{const {row}=await load(req),bytes=await storage.read(row);res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Content-Security-Policy","sandbox; default-src 'none'");res.type(row.contentType);res.attachment(row.filename);res.send(bytes);}));
 router.use((error:unknown,_req:Request,res:Response,next:NextFunction)=>{if(error instanceof multer.MulterError){res.status(400).json({error:{code:"INVALID_ATTACHMENT_UPLOAD",message:"Unggah tepat satu file PDF/JPEG/PNG/WEBP maksimal 5 MiB dengan target dokumen yang benar."}});return;}if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==="P2034"){res.status(409).json({error:{code:"ATTACHMENT_CONFLICT",message:"Target dokumen berubah bersamaan. Muat ulang sebelum mengunggah kembali."}});return;}if(error instanceof Prisma.PrismaClientKnownRequestError&&["P2021","P2022"].includes(error.code)){res.status(503).json({error:{code:"ATTACHMENT_NOT_READY",message:"Metadata dokumen belum tersedia di server."}});return;}next(error);});return router;
}
export const attachmentsRouter=createAttachmentsRouter();
