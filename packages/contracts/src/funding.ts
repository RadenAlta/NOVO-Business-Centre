export const fundingRoles = {
  read: ["OWNER", "ADMIN", "SUPER_ADMIN", "CHAIRMAN", "TREASURER", "FINANCE_OFFICER", "AUDITOR"],
  post: ["OWNER", "ADMIN", "SUPER_ADMIN", "TREASURER", "FINANCE_OFFICER"],
  configure: ["OWNER", "ADMIN", "SUPER_ADMIN", "TREASURER"],
} as const;
export const canUseFunding = (role: string, action: keyof typeof fundingRoles) => (fundingRoles[action] as readonly string[]).includes(role);
export type FundingCategory = { id: string; code: string; name: string; restricted: boolean; allowWithdrawal: boolean; allowRefund: boolean; active: boolean };
export type FundingAccount = { id: string; accountNo: string; categoryId: string | null; member: { id: string; memberNo: string; name: string }; category: FundingCategory | null; balance: string };
export type FundingEntry = { id: string; direction: "CREDIT" | "DEBIT"; amount: string; reference: string; description: string; kind: "LEGACY" | "DEPOSIT" | "WITHDRAWAL" | "REFUND" | "REVERSAL"; reversalOfId: string | null; occurredAt: string };
export type FundingList<T> = { data: T[]; total: number; page: number; pageSize: number };
export type FundingReport = { accountCount: number; credits: string; debits: string; balance: string; restrictedBalance: string; unclassifiedBalance: string };
