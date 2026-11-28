export const reportUnits=["STORE","SHUTTLE","CATERING","FUNDING","FINANCING","ACTIVITY"] as const;
export type ReportUnit=typeof reportUnits[number];
const financial=["OWNER","ADMIN","SUPER_ADMIN","TREASURER","FINANCE_OFFICER","AUDITOR"] as const;
export const reportRoles={STORE:financial,SHUTTLE:["OWNER","ADMIN","SUPER_ADMIN","TREASURER","FINANCE_OFFICER"],CATERING:[...financial,"CHAIRMAN","CATERING_MANAGER","ADMIN_STAFF","BUSINESS_DEVELOPMENT"],FUNDING:[...financial,"CHAIRMAN"],FINANCING:[...financial,"CHAIRMAN","PROCUREMENT_OFFICER"],ACTIVITY:["OWNER","ADMIN","SUPER_ADMIN","ADMIN_STAFF","CHAIRMAN","ANALYST","AUDITOR"]} as const;
export const canReadReport=(role:string,unit:ReportUnit)=>(reportRoles[unit] as readonly string[]).includes(role);
export type ReportMetric={key:string;label:string;kind:"MONEY"|"COUNT"|"QUANTITY";value:string|null;basis:string};
export type ReportRow={id:string;reference:string;occurredAt:string;event:string;amount:string|null;cost:string|null;quantity:string|null;method:string|null;detail:string|null};
export type CoreReport={unit:ReportUnit;from:string;to:string;timezone:"Asia/Jakarta";generatedAt:string;consistency:"READ_ONLY_REPEATABLE_READ";reconciliation:"REVIEW"|"NO_FLAGS";metrics:ReportMetric[];rows:ReportRow[];total:number;page:number;pageSize:number;notes:string[]};
