export const activityCategories = ["INVENTORY", "SALES", "SERVICE", "ADMINISTRATION"] as const;
export const activityUnits = ["STORE", "SHUTTLE", "CATERING", "FUNDING", "FINANCING"] as const;
export type ActivityCategory = (typeof activityCategories)[number];
export type ActivityUnit = (typeof activityUnits)[number];

const permissions = {
  create: ["OWNER", "ADMIN", "SUPER_ADMIN", "ADMIN_STAFF"],
  history: ["OWNER", "ADMIN", "SUPER_ADMIN", "ADMIN_STAFF"],
  correct: ["OWNER", "ADMIN", "SUPER_ADMIN"],
  aggregate: ["OWNER", "ADMIN", "SUPER_ADMIN", "ADMIN_STAFF", "CHAIRMAN", "ANALYST", "AUDITOR"],
  audit: ["OWNER", "ADMIN", "SUPER_ADMIN", "AUDITOR"],
} satisfies Record<string, readonly string[]>;

export function canManageActivity(role: string, action: keyof typeof permissions): boolean {
  return (permissions[action] as readonly string[]).includes(role);
}

export type ActivityRecord = {
  id: string;
  unitCode: ActivityUnit;
  noteDeidentified: string;
  category: ActivityCategory;
  revision: number;
  occurredAt: string;
};

export type ActivityAggregate = {
  from: string;
  to: string;
  timezone: "Asia/Jakarta";
  unitCode: ActivityUnit | null;
  total: number;
  categories: Record<ActivityCategory, number>;
  days: { day: string; count: number }[];
};
