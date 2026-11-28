import type {Prisma,FinancingApplication} from "@prisma/client";
import {canUseAttachment,type FinancingProofType} from "@novo/contracts/attachments";
import {env} from "./env.js";
import {LocalAttachmentStorage,type AttachmentStorage} from "./attachment-storage.js";
import {financingProofFingerprint,attachmentBinding,type TargetContext} from "./attachment-policy.js";
import type {AuthContext} from "./types.js";
import {HttpError} from "./lib.js";
export const attachmentStorage=new LocalAttachmentStorage(env.UPLOAD_DIR);
/** Selected proof is rechecked from the same transaction snapshot as the financial transition. */
export async function requireFinancingProof(tx:Prisma.TransactionClient,a:AuthContext,row:FinancingApplication,kind:FinancingProofType,attachmentId:string,storage:AttachmentStorage=attachmentStorage){
 if(row.tenantId!==a.tenantId)throw new HttpError(404,"NOT_FOUND","Pengajuan tidak ditemukan pada workspace ini.");
 if(!canUseAttachment(a.role,kind,"read"))throw new HttpError(403,"FORBIDDEN","Peran Anda tidak memiliki akses bukti ini.");
 const proof=await tx.attachment.findFirst({where:{id:attachmentId,tenantId:a.tenantId,entityId:row.id,entityType:kind}});
 if(!proof)throw new HttpError(409,"FINANCING_PROOF_REQUIRED","Pilih bukti tersimpan yang terkait pengajuan dan jenis dokumen ini.");
 const audit=await tx.auditLog.findFirst({where:{tenantId:a.tenantId,entityType:"Attachment",entityId:proof.id,action:"upload"},orderBy:{createdAt:"asc"},select:{after:true}});
 const context:TargetContext={entityType:kind,entityId:row.id,fingerprint:financingProofFingerprint(row,kind),revision:row.revision};
 if(attachmentBinding(audit?.after,proof,context)!=="CURRENT")throw new HttpError(409,"FINANCING_PROOF_STALE","Bukti tidak terikat ke snapshot biaya/BAST saat ini. Unggah bukti yang sesuai tanpa menghapus histori.");
 await storage.read(proof);
 return {attachmentId:proof.id,sha256:proof.sha256,snapshotFingerprint:context.fingerprint!};
}
