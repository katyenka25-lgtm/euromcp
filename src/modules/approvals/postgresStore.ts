import type { ApprovalRecord, ApprovalStatus, ApprovalStore } from "./store.js";
import type { Locale } from "../../core/locales.js";
import type { SqlRunner } from "../../core/pgClient.js";

interface ApprovalRow {
  id: string;
  token: string;
  owner_key_hash: string;
  title: string;
  summary: string;
  details: Record<string, unknown> | unknown[] | null;
  locale: string;
  status: string;
  decision_note: string | null;
  decided_at: Date | string | null;
  created_at: Date | string;
  expires_at: Date | string;
  callback_url: string | null;
  callback_status: string | null;
  approver_email: string | null;
  email_sent: boolean | null;
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

function toRecord(r: ApprovalRow): ApprovalRecord {
  return {
    id: r.id,
    token: r.token,
    ownerKeyHash: r.owner_key_hash,
    title: r.title,
    summary: r.summary,
    details: typeof r.details === "string" ? JSON.parse(r.details) : (r.details ?? null),
    locale: r.locale as Locale,
    status: r.status as ApprovalStatus,
    decisionNote: r.decision_note ?? null,
    decidedAt: r.decided_at ? iso(r.decided_at) : null,
    createdAt: iso(r.created_at),
    expiresAt: iso(r.expires_at),
    callbackUrl: r.callback_url ?? null,
    callbackStatus: r.callback_status ?? null,
    approverEmail: r.approver_email ?? null,
    emailSent: r.email_sent ?? false,
  };
}

const COLS = "id, token, owner_key_hash, title, summary, details, locale, status, decision_note, decided_at, created_at, expires_at, callback_url, callback_status, approver_email, email_sent";

export const APPROVAL_SQL = {
  upsert:
    "INSERT INTO approvals (" + COLS + ") VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) " +
    "ON CONFLICT (id) DO UPDATE SET token = EXCLUDED.token, owner_key_hash = EXCLUDED.owner_key_hash, title = EXCLUDED.title, " +
    "summary = EXCLUDED.summary, details = EXCLUDED.details, locale = EXCLUDED.locale, status = EXCLUDED.status, " +
    "decision_note = EXCLUDED.decision_note, decided_at = EXCLUDED.decided_at, expires_at = EXCLUDED.expires_at, " +
    "callback_url = EXCLUDED.callback_url, callback_status = EXCLUDED.callback_status, approver_email = EXCLUDED.approver_email, " +
    "email_sent = EXCLUDED.email_sent",
  /** Single-use decision: only a still-pending, unexpired row is updated; concurrent callers get no row back. */
  decideById:
    "UPDATE approvals SET status = $2, decision_note = COALESCE($3, decision_note), decided_at = COALESCE($4::timestamptz, NOW()) " +
    "WHERE id = $1 AND status = 'pending' AND expires_at > NOW() RETURNING " + COLS,
  decideByToken:
    "UPDATE approvals SET status = $1, decision_note = $2, decided_at = NOW() " +
    "WHERE token = $3 AND status = 'pending' AND expires_at > NOW() RETURNING *",
};

function params(rec: ApprovalRecord): unknown[] {
  return [
    rec.id, rec.token, rec.ownerKeyHash, rec.title, rec.summary,
    rec.details === undefined || rec.details === null ? null : JSON.stringify(rec.details),
    rec.locale, rec.status, rec.decisionNote ?? null, rec.decidedAt ?? null, rec.createdAt, rec.expiresAt,
    rec.callbackUrl ?? null, rec.callbackStatus ?? null, rec.approverEmail ?? null, rec.emailSent ?? false,
  ];
}

/** ApprovalStore backed by Postgres (Netlify Database) with atomic single-use decisions. */
export class PostgresApprovalStore implements ApprovalStore {
  constructor(private readonly db: SqlRunner) {}

  async create(rec: ApprovalRecord) {
    await this.db.query(APPROVAL_SQL.upsert, params(rec));
  }
  async save(rec: ApprovalRecord) {
    await this.db.query(APPROVAL_SQL.upsert, params(rec));
  }
  /** Import helper: never overwrites an existing row. */
  async insertIfMissing(rec: ApprovalRecord) {
    await this.db.query(
      "INSERT INTO approvals (" + COLS + ") VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) ON CONFLICT DO NOTHING",
      params(rec),
    );
  }
  private async one(sql: string, p: unknown[]) {
    const rows = await this.db.query<ApprovalRow>(sql, p);
    return rows[0] ? toRecord(rows[0]) : null;
  }
  getById(id: string) {
    return this.one("SELECT " + COLS + " FROM approvals WHERE id = $1", [id]);
  }
  getByToken(token: string) {
    return this.one("SELECT " + COLS + " FROM approvals WHERE token = $1", [token]);
  }
  async decideIfPending(id: string, update: Partial<ApprovalRecord>) {
    if (!update.status || update.status === "pending") throw new Error("decideIfPending requires a decided status");
    const rows = await this.db.query<ApprovalRow>(APPROVAL_SQL.decideById, [id, update.status, update.decisionNote ?? null, update.decidedAt ?? null]);
    return rows[0] ? toRecord(rows[0]) : null;
  }
  /** Token-based variant of the single-use decision (same guarantee). */
  async decideByToken(token: string, status: "approved" | "rejected", note: string | null) {
    const rows = await this.db.query<ApprovalRow>(APPROVAL_SQL.decideByToken, [status, note, token]);
    return rows[0] ? toRecord(rows[0]) : null;
  }
  async listByOwner(ownerKeyHash: string) {
    return (await this.db.query<ApprovalRow>("SELECT " + COLS + " FROM approvals WHERE owner_key_hash = $1 ORDER BY created_at DESC", [ownerKeyHash])).map(toRecord);
  }

  async deleteByOwner(ownerKeyHash: string) {
    const rows = await this.db.query<{ id: string }>("DELETE FROM approvals WHERE owner_key_hash = $1 RETURNING id", [ownerKeyHash]);
    return rows.length;
  }
  /** Retention rule (AGB 10.3 / AVV 9.2): delete 12 months after expiry of validity. */
  async deleteExpiredBefore(cutoff: Date) {
    const rows = await this.db.query<{ id: string }>("DELETE FROM approvals WHERE expires_at < $1::timestamptz RETURNING id", [cutoff.toISOString()]);
    return rows.length;
  }
}
