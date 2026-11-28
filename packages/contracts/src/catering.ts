export const cateringActions = {
  read: ["OWNER", "ADMIN", "SUPER_ADMIN", "CHAIRMAN", "TREASURER", "CATERING_MANAGER", "ADMIN_STAFF", "BUSINESS_DEVELOPMENT", "FINANCE_OFFICER", "AUDITOR"],
  manage: ["OWNER", "ADMIN", "SUPER_ADMIN", "CATERING_MANAGER", "ADMIN_STAFF", "BUSINESS_DEVELOPMENT"],
  finance: ["OWNER", "ADMIN", "SUPER_ADMIN", "TREASURER"],
} as const;
export function canUseCatering(role: string, action: keyof typeof cateringActions) { return (cateringActions[action] as readonly string[]).includes(role); }
export type CateringVendor = { id: string; code: string; name: string; active: boolean };
export type CateringPackage = { id: string; vendorId: string; name: string; kind: "LUNCH" | "SNACK"; servicePrice: number; feeBps: number; active: boolean; vendor: CateringVendor };
export type CateringParticipant = { id: string; identityId: string; active: boolean; identity: { id: string; fullName: string; identifier: string; type: string; active?: boolean } };
export type CateringPayment = { id: string; amount: number; method: "CASH" | "TRANSFER" | "QRIS"; reference: string; createdAt: string };
export type CateringInvoice = { id: string; periodId: string; invoiceNo: string; vendorName: string; packageName: string; participantCount: number; servicePrice: number; feeBps: number; serviceValue: number; feeAmount: number; status: "ISSUED" | "PAID"; payments: CateringPayment[] };
export type CateringPeriod = { id: string; title: string; startsAt: string; endsAt: string; status: "OPEN" | "INVOICED"; packageId: string; servicePrice: number; feeBps: number; package: CateringPackage; invoice: CateringInvoice | null };
export type CateringReport = { invoiceCount: number; serviceValue: number; feeBilled: number; feeReceived: number; feeOutstanding: number };
export type CateringList<T> = { data: T[]; total: number; page: number; pageSize: number };
