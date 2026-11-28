export const attachmentTargets=["Payment","MasterDataRecord","Invoice","ProcurementRequest","FinancingCost","FinancingBAST"] as const;
export type AttachmentTarget=typeof attachmentTargets[number];
export const financingProofTypes=["FinancingCost","FinancingBAST"] as const;
export type FinancingProofType=typeof financingProofTypes[number];
const finance=["OWNER","ADMIN","SUPER_ADMIN","TREASURER","FINANCE_OFFICER"] as const;
export const attachmentRoles={
 Payment:{read:[...finance,"CASHIER","AUDITOR"],upload:[...finance,"CASHIER"]},
 MasterDataRecord:{read:["OWNER","ADMIN","SUPER_ADMIN","ADMIN_STAFF"],upload:["OWNER","ADMIN","SUPER_ADMIN","ADMIN_STAFF"]},
 Invoice:{read:[...finance,"AUDITOR"],upload:finance},
 ProcurementRequest:{read:[...finance,"PROCUREMENT_OFFICER"],upload:["OWNER","ADMIN","SUPER_ADMIN","PROCUREMENT_OFFICER"]},
 FinancingCost:{read:[...finance,"CHAIRMAN","PROCUREMENT_OFFICER","AUDITOR"],upload:["OWNER","ADMIN","SUPER_ADMIN","PROCUREMENT_OFFICER"]},
 FinancingBAST:{read:[...finance,"CHAIRMAN","PROCUREMENT_OFFICER","AUDITOR"],upload:["OWNER","ADMIN","SUPER_ADMIN","PROCUREMENT_OFFICER"]},
} as const;
export const canUseAttachment=(role:string,target:AttachmentTarget,action:"read"|"upload")=>(attachmentRoles[target][action] as readonly string[]).includes(role);
export type AttachmentBinding="CURRENT"|"STALE"|"LEGACY_UNBOUND"|"NOT_APPLICABLE";
export type AttachmentRecord={id:string;entityType:AttachmentTarget;entityId:string;filename:string;contentType:string;size:number;createdAt:string;status:"RECORDED";binding:AttachmentBinding};
export type AttachmentList={data:AttachmentRecord[];total:number;page:number;pageSize:number};
export const MAX_ATTACHMENT_BYTES=5*1024*1024;
