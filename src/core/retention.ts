import type { KeyStore } from "../auth/store.js";
import type { ApprovalStore } from "../modules/approvals/store.js";

/** Approval records are kept for 12 months after their validity (expiresAt) ends (AGB 10.3, privacy 6, AVV 9.2). */
export const APPROVAL_RETENTION_MONTHS = 12;
/** Rate-limit counters are deleted at the latest 7 days after the day concerned (privacy 6). */
export const RATE_COUNTER_RETENTION_DAYS = 7;

export function approvalRetentionCutoff(now: Date = new Date()): Date {
  const d = new Date(now.getTime());
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() - APPROVAL_RETENTION_MONTHS);
  // Handle month-end overflow (e.g. 31 March minus 1 month) conservatively.
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return d;
}

export interface RetentionDeps {
  store: KeyStore;
  approvals?: ApprovalStore;
}

export interface RetentionResult {
  ranAt: string;
  approvalCutoff: string;
  approvalsDeleted: number;
  rateCountersDeleted: number;
}

/** Delete approval records expired more than 12 months ago and stale rate-limit counters. */
export async function runRetentionCleanup(deps: RetentionDeps, now: Date = new Date()): Promise<RetentionResult> {
  const cutoff = approvalRetentionCutoff(now);
  let approvalsDeleted = 0;
  if (deps.approvals?.deleteExpiredBefore) approvalsDeleted = await deps.approvals.deleteExpiredBefore(cutoff);
  let rateCountersDeleted = 0;
  if (deps.store.deleteCountersBefore) {
    rateCountersDeleted = await deps.store.deleteCountersBefore(new Date(now.getTime() - RATE_COUNTER_RETENTION_DAYS * 86_400_000));
  }
  return { ranAt: now.toISOString(), approvalCutoff: cutoff.toISOString(), approvalsDeleted, rateCountersDeleted };
}

let lastOpportunistic = 0;
const OPPORTUNISTIC_INTERVAL_MS = 6 * 3_600_000;

/**
 * Lightweight opportunistic cleanup (at most once per 6 hours per function instance), so retention
 * is enforced even if the daily scheduled function is delayed. Never throws.
 */
export async function maybeRunRetentionCleanup(deps: RetentionDeps, now: Date = new Date()): Promise<void> {
  if (now.getTime() - lastOpportunistic < OPPORTUNISTIC_INTERVAL_MS) return;
  lastOpportunistic = now.getTime();
  try {
    await runRetentionCleanup(deps, now);
  } catch (e) {
    console.error("retention cleanup failed:", (e as Error).message);
  }
}
