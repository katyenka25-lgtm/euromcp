import type { BlobStoreLike } from "../../auth/netlifyBlobsStore.js";
import type { Locale } from "../../core/locales.js";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "canceled" | "expired";

export interface ApprovalRecord {
  id: string;
  token: string;
  ownerKeyHash: string;
  title: string;
  summary: string;
  details?: Record<string, unknown> | unknown[] | null;
  locale: Locale;
  status: ApprovalStatus;
  decisionNote?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  expiresAt: string;
  callbackUrl?: string | null;
  callbackStatus?: string | null;
  approverEmail?: string | null;
  emailSent?: boolean;
}

export interface ApprovalStore {
  create(rec: ApprovalRecord): Promise<void>;
  getById(id: string): Promise<ApprovalRecord | null>;
  getByToken(token: string): Promise<ApprovalRecord | null>;
  save(rec: ApprovalRecord): Promise<void>;
  /**
   * Atomically move a pending record to a decided state. Returns the updated record,
   * or null if the record was no longer pending (single-use guarantee).
   */
  decideIfPending(id: string, update: Partial<ApprovalRecord>): Promise<ApprovalRecord | null>;
  listByOwner(ownerKeyHash: string): Promise<ApprovalRecord[]>;
}

export class InMemoryApprovalStore implements ApprovalStore {
  private byId = new Map<string, ApprovalRecord>();
  private tokens = new Map<string, string>();
  async create(rec: ApprovalRecord) { this.byId.set(rec.id, { ...rec }); this.tokens.set(rec.token, rec.id); }
  async getById(id: string) { const r = this.byId.get(id); return r ? structuredClone(r) : null; }
  async getByToken(token: string) { const id = this.tokens.get(token); return id ? this.getById(id) : null; }
  async save(rec: ApprovalRecord) { this.byId.set(rec.id, structuredClone(rec)); this.tokens.set(rec.token, rec.id); }
  async decideIfPending(id: string, update: Partial<ApprovalRecord>) {
    const r = this.byId.get(id);
    if (!r || r.status !== "pending") return null;
    const next = { ...r, ...update };
    this.byId.set(id, next);
    return structuredClone(next);
  }
  async listByOwner(ownerKeyHash: string) {
    return [...this.byId.values()].filter((r) => r.ownerKeyHash === ownerKeyHash).map((r) => structuredClone(r));
  }
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, "_");

/**
 * ApprovalStore on Netlify Blobs:
 *   approvals/<id>              -> record
 *   approval-tokens/<token>     -> { id }
 *   approvals-owner/<owner>/<id>-> 1 (index)
 * Blobs has no compare-and-swap, so decideIfPending re-reads after writing and uses a
 * short "decision lock" blob (onlyIfNew) to make concurrent decisions single-use.
 */
export class NetlifyBlobsApprovalStore implements ApprovalStore {
  constructor(private readonly blobs: BlobStoreLike) {}

  async create(rec: ApprovalRecord) {
    await this.save(rec);
    await this.blobs.setJSON("approvals-owner/" + safe(rec.ownerKeyHash) + "/" + safe(rec.id), 1);
  }
  async getById(id: string) {
    return ((await this.blobs.get("approvals/" + safe(id), { type: "json" })) as ApprovalRecord | null) ?? null;
  }
  async getByToken(token: string) {
    const ref = (await this.blobs.get("approval-tokens/" + safe(token), { type: "json" })) as { id?: string } | null;
    return ref?.id ? this.getById(ref.id) : null;
  }
  async save(rec: ApprovalRecord) {
    await this.blobs.setJSON("approvals/" + safe(rec.id), rec);
    await this.blobs.setJSON("approval-tokens/" + safe(rec.token), { id: rec.id });
  }
  async decideIfPending(id: string, update: Partial<ApprovalRecord>) {
    const cur = await this.getById(id);
    if (!cur || cur.status !== "pending") return null;
    const lock = await this.blobs.setJSON("approval-locks/" + safe(id), { at: Date.now() }, { onlyIfNew: true });
    if (!lock.modified) return null;
    const fresh = await this.getById(id);
    if (!fresh || fresh.status !== "pending") return null;
    const next = { ...fresh, ...update };
    await this.save(next);
    return next;
  }
  async listByOwner(ownerKeyHash: string) {
    const prefix = "approvals-owner/" + safe(ownerKeyHash) + "/";
    const { blobs } = await this.blobs.list({ prefix });
    const out: ApprovalRecord[] = [];
    for (const b of blobs) {
      const r = await this.getById(b.key.slice(prefix.length));
      if (r) out.push(r);
    }
    return out;
  }
}
