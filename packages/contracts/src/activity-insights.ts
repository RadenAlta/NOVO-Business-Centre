import type { ActivityAggregate, ActivityCategory } from "./activity.js";

export type ActivityInsightReason = "DISABLED" | "NOT_CONFIGURED" | "EMPTY_DATA" | "TIMEOUT" | "UNAVAILABLE" | "INVALID_RESPONSE" | null;
export type ActivityInsight = {
  version: 1;
  mode: "AGGREGATE_ONLY" | "GENERATIVE";
  reason: ActivityInsightReason;
  model: string | null;
  aggregate: ActivityAggregate;
  narrative: {
    headline: string;
    facts: { category: ActivityCategory; count: number }[];
    recommendations: string[];
  };
};
export type ActivityInsightRecord = { id: string; createdAt: string; insight: ActivityInsight | null };
