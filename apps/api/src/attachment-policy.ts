import {createHash} from "node:crypto";
import type {Prisma,FinancingApplication,Attachment} from "@prisma/client";
import {attachmentTargets,canUseAttachment,type AttachmentTarget,type FinancingProofType,type AttachmentBinding,type AttachmentRecord} from "@novo/contracts/attachments";
import {HttpError} from "./lib.js";
import type {AuthContext} from "./types.js";
type Db=Pick<Prisma.TransactionClient,"payment"|"invoice"|"masterDataRecord"|"procurementRequest"|"financingApplication"|"auditLog">;
export type TargetContext={entityType:AttachmentTarget;entityId:string;fingerprint:string|null;revision:number|null};
const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,canonical(v)])):value;
export function financingProofFingerprint(row:FinancingApplication,kind:FinancingProofType):string|null{
 if(!row.stage||!row.procurementId||!row.actualHpp||!row.sellingPrice||!row.actualItems)return null;
 const cost={applicationId:row.id,procurementId:row.procurementId,actualHpp:row.actualHpp.toFixed(2),sellingPrice:row.sellingPrice.toFixed(2),actualItems:row.actualItems,costReference:row.costReference,commercialBasis:row.commercialBasis};
 if(kind==="FinancingBAST"&&(!row.bastNo||!row.receivedBy||!row.deliveredAt))return null;
 const snapshot=kind==="FinancingCost"?cost:{...cost,bastNo:row.bastNo,receivedBy:row.receivedBy,deliveredAt:row.deliveredAt?.toISOString(),bastNotes:row.bastNotes};
 return createHash("sha256").update(JSON.stringify(canonical(snapshot))).digest("hex");
}
export async function authorizeAttachmentTarget(db:Db,a:AuthContext,entityType:AttachmentTarget,entityId:string,action:"read"|"upload"):Promise<TargetContext>{
 if(!canUseAttachment(a.role,entityType,action))throw new HttpError(403,"FORBIDDEN","Peran Anda tidak diizinkan mengakses dokumen target ini.");
 const context:TargetContext={entityType,entityId,fingerprint:null,revision:null};let record:unknown;
 if(entityType==="Payment")record=await db.payment.findFirst({where:{id:entityId,tenantId:a.tenantId,invoice:{tenantId:a.tenantId}},select:{id:true}});
 else if(entityType==="Invoice")record=await db.invoice.findFirst({where:{id:entityId,tenantId:a.tenantId},select:{id:true}});
 else if(entityType==="MasterDataRecord")record=await db.masterDataRecord.findFirst({where:{id:entityId,tenantId:a.tenantId},select:{id:true}});
 else if(entityType==="ProcurementRequest")record=await db.procurementRequest.findFirst({where:{id:entityId,tenantId:a.tenantId},select:{id:true}});
 else{
  const row=await db.financingApplication.findFirst({where:{id:entityId,tenantId:a.tenantId}});record=row;
  if(row){context.fingerprint=financingProofFingerprint(row,entityType);context.revision=row.revision;
   if(action==="upload"){
    const stages=entityType==="FinancingCost"?["PROCURED","TERMS_APPROVED","DELIVERED","INVOICED","CLOSED"]:["DELIVERED","INVOICED","CLOSED"];
    if(!row.stage||!stages.includes(row.stage)||!context.fingerprint)throw new HttpError(409,"ATTACHMENT_TARGET_NOT_READY",entityType==="FinancingCost"?"Catat biaya aktual sebelum mengunggah bukti biaya.":"Catat BAST penuh sebelum mengunggah bukti serah terima.");
   }
  }
 }
 if(!record)throw new HttpError(404,"NOT_FOUND","Target dokumen tidak ditemukan pada workspace ini.");return context;
}
export function attachmentBinding(after:unknown,meta:Pick<Attachment,"sha256"|"entityType"|"entityId">,context:TargetContext):AttachmentBinding{
 if(!["FinancingCost","FinancingBAST"].includes(meta.entityType))return "NOT_APPLICABLE";
 const data=after&&typeof after==="object"?after as Record<string,unknown>:{};
 if(typeof data.snapshotFingerprint!=="string"||data.sha256!==meta.sha256||data.entityType!==meta.entityType||data.entityId!==meta.entityId)return "LEGACY_UNBOUND";
 return context.fingerprint&&data.snapshotFingerprint===context.fingerprint?"CURRENT":"STALE";
}
export async function attachmentPublic(db:Pick<Prisma.TransactionClient,"auditLog">,a:AuthContext,row:Attachment,context:TargetContext):Promise<AttachmentRecord>{
 const event=await db.auditLog.findFirst({where:{tenantId:a.tenantId,entityType:"Attachment",entityId:row.id,action:"upload"},orderBy:{createdAt:"asc"},select:{after:true}});
 return {id:row.id,entityType:context.entityType,entityId:row.entityId,filename:row.filename,contentType:row.contentType,size:row.size,createdAt:row.createdAt.toISOString(),status:"RECORDED",binding:attachmentBinding(event?.after,row,context)};
}
export function knownAttachmentTarget(value:string):AttachmentTarget{if(!(attachmentTargets as readonly string[]).includes(value))throw new HttpError(403,"ATTACHMENT_TARGET_UNSUPPORTED","Jenis dokumen historis ini belum memiliki kebijakan akses yang disetujui.");return value as AttachmentTarget;}
