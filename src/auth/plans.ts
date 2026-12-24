export type Plan = "free" | "starter" | "pro" | "business";

export interface PlanConfig {
  plan: Plan;
  name: string;
  monthlyPriceEur: number;
  monthlyCallLimit: number;
}

export const PLANS: Record<Plan, PlanConfig> = {
  free: { plan: "free", name: "Free", monthlyPriceEur: 0, monthlyCallLimit: 100 },
  starter: { plan: "starter", name: "Starter", monthlyPriceEur: 19, monthlyCallLimit: 2500 },
  pro: { plan: "pro", name: "Pro", monthlyPriceEur: 49, monthlyCallLimit: 15000 },
  business: { plan: "business", name: "Business", monthlyPriceEur: 129, monthlyCallLimit: 60000 },
};

export function isPlan(x: unknown): x is Plan {
  return typeof x === "string" && x in PLANS;
}
