export const financingRoles={
 read:["OWNER","ADMIN","SUPER_ADMIN","TREASURER","CHAIRMAN","FINANCE_OFFICER","PROCUREMENT_OFFICER","AUDITOR"],
 request:["OWNER","ADMIN","SUPER_ADMIN","FINANCE_OFFICER","PROCUREMENT_OFFICER"],
 approve:["OWNER","ADMIN","SUPER_ADMIN","TREASURER"],
 procure:["OWNER","ADMIN","SUPER_ADMIN","PROCUREMENT_OFFICER"],
 finance:["OWNER","ADMIN","SUPER_ADMIN","TREASURER","FINANCE_OFFICER"],
} as const;
export const canUseFinancing=(role:string,action:keyof typeof financingRoles)=>(financingRoles[action] as readonly string[]).includes(role);
export type FinancingItem={name:string;quantity:number;unitCost:number};
export type FinancingStage="SUBMITTED"|"REQUEST_APPROVED"|"PROCURED"|"TERMS_APPROVED"|"DELIVERED"|"INVOICED"|"CLOSED"|"REJECTED";
export type FinancingReceipt={id:string;amount:string;reference:string;description:string;method:string;reversalOfId:string|null;createdAt:string};
export type FinancingRecord={id:string;applicationNo:string;purpose:string;principal:string;outstanding:string;status:string;stage:FinancingStage|null;revision:number;member:{id:string;name:string;memberNo:string};procurement:{id:string;requestNo:string;supplier:string|null;status:string}|null;items:FinancingItem[]|null;actualItems:FinancingItem[]|null;actualHpp:string|null;sellingPrice:string|null;costReference:string|null;commercialBasis:string|null;requestDecision:string|null;requestedById:string|null;procuredById:string|null;requestApprovedById:string|null;termsApprovedById:string|null;bastNo:string|null;receivedBy:string|null;deliveredAt:string|null;bastNotes:string|null;invoiceNo:string|null;invoiceAt:string|null;receivables:{id:string;amount:string;paidAmount:string;dueDate:string}[];receipts?:FinancingReceipt[]};
export type FinancingList<T>={data:T[];total:number;page:number;pageSize:number};
export type FinancingReport={invoiceCount:number;actualHpp:string;sellingPrice:string;grossMargin:string;received:string;outstanding:string};
