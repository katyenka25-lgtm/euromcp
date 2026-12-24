import { randomBytes, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { ApiError } from "../../core/errors.js";
import { isLocale, type Locale } from "../../core/locales.js";
import type { ApprovalRecord, ApprovalStatus, ApprovalStore } from "./store.js";
import { APPROVAL_I18N } from "./i18n.js";

export interface ApprovalDeps {
  approvals: ApprovalStore;
  email?: { resendApiKey?: string; from?: string; fetchImpl?: typeof fetch };
  /** Injectable fetch for callbacks (tests). */
  fetchImpl?: typeof fetch;
  /** Skip DNS resolution in SSRF checks (tests). */
  skipDnsCheck?: boolean;
}

export interface OperationRuntime {
  origin?: string;
  ownerKeyHash?: string;
  approvals?: ApprovalDeps;
}

// ---------------------------------------------------------------- helpers
export function escapeHtml(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function isPrivateIp(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v.includes(":")) {
    if (v === "::1" || v === "::") return true;
    if (v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb")) return true;
    const m = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return isPrivateIp(m[1]!);
    return false;
  }
  const p = v.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return true;
  const [a, b] = p as [number, number, number, number];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/** SSRF guard: only public https URLs. Returns an error string or null if OK. */
export async function checkCallbackUrl(raw: string, skipDns = false): Promise<string | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return "callbackUrl is not a valid URL"; }
  if (u.protocol !== "https:") return "callbackUrl must use https://";
  if (u.username || u.password) return "callbackUrl must not contain credentials";
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".") && !host.includes(":")) {
    return "callbackUrl must point to a public host";
  }
  if (/^[\d.]+$/.test(host) || host.includes(":")) {
    if (isPrivateIp(host)) return "callbackUrl points to a private or reserved IP address";
    return null;
  }
  if (!skipDns) {
    try {
      const addrs = await lookup(host, { all: true });
      if (addrs.some((a) => isPrivateIp(a.address))) return "callbackUrl resolves to a private or reserved IP address";
    } catch {
      return "callbackUrl host could not be resolved";
    }
  }
  return null;
}

function effectiveStatus(r: ApprovalRecord, now = Date.now()): ApprovalStatus {
  if (r.status === "pending" && Date.parse(r.expiresAt) <= now) return "expired";
  return r.status;
}

async function refreshExpiry(store: ApprovalStore, r: ApprovalRecord): Promise<ApprovalRecord> {
  if (r.status === "pending" && effectiveStatus(r) === "expired") {
    const next = { ...r, status: "expired" as const };
    await store.save(next);
    return next;
  }
  return r;
}

function publicView(r: ApprovalRecord, origin?: string) {
  return {
    id: r.id,
    status: r.status,
    title: r.title,
    summary: r.summary,
    details: r.details ?? null,
    locale: r.locale,
    decisionNote: r.decisionNote ?? null,
    decidedAt: r.decidedAt ?? null,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    approvalUrl: (origin ?? "") + "/approve/" + r.token,
    callbackUrl: r.callbackUrl ?? null,
    callbackStatus: r.callbackStatus ?? null,
    approverEmail: r.approverEmail ?? null,
    emailSent: r.emailSent ?? false,
  };
}

function requireOwner(rt: OperationRuntime): { store: ApprovalStore; owner: string; deps: ApprovalDeps } {
  if (!rt.approvals) throw new ApiError(500, "approvals_unavailable", "Approval store not configured");
  if (!rt.ownerKeyHash) throw new ApiError(401, "missing_api_key", "API key required");
  return { store: rt.approvals.approvals, owner: rt.ownerKeyHash, deps: rt.approvals };
}

async function ownedRecord(store: ApprovalStore, owner: string, id: string): Promise<ApprovalRecord> {
  const r = await store.getById(id);
  if (!r || r.ownerKeyHash !== owner) throw new ApiError(404, "approval_not_found", "Approval not found");
  return refreshExpiry(store, r);
}

async function sendApprovalEmail(to: string, rec: ApprovalRecord, url: string, cfg: ApprovalDeps["email"]): Promise<boolean> {
  if (!cfg?.resendApiKey || !cfg?.from) return false;
  const L = APPROVAL_I18N[rec.locale];
  try {
    const f = cfg.fetchImpl ?? fetch;
    const res = await f("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: "Bearer " + cfg.resendApiKey, "content-type": "application/json" },
      body: JSON.stringify({
        from: cfg.from, to: [to],
        subject: L.emailSubject + ": " + rec.title,
        html: "<p>" + escapeHtml(L.emailIntro) + "</p><h2>" + escapeHtml(rec.title) + "</h2><p>" + escapeHtml(rec.summary) +
          '</p><p><a href="' + escapeHtml(url) + '">' + escapeHtml(L.emailButton) + "</a></p><p>" + escapeHtml(L.expires) + ": " + escapeHtml(rec.expiresAt) + "</p>",
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- operations
export interface CreateApprovalInput {
  title: string;
  summary: string;
  details?: Record<string, unknown> | unknown[];
  locale?: Locale;
  expiresInMinutes?: number;
  callbackUrl?: string;
  approverEmail?: string;
}

export async function createApproval(input: CreateApprovalInput, rt: OperationRuntime) {
  const { store, owner, deps } = requireOwner(rt);
  let callbackUrl: string | null = null;
  if (input.callbackUrl) {
    const err = await checkCallbackUrl(input.callbackUrl, deps.skipDnsCheck);
    if (err) throw new ApiError(400, "invalid_callback_url", err);
    callbackUrl = input.callbackUrl;
  }
  const minutes = input.expiresInMinutes ?? 60 * 24;
  const now = Date.now();
  const rec: ApprovalRecord = {
    id: "apr_" + randomUUID().replace(/-/g, "").slice(0, 20),
    token: randomBytes(32).toString("base64url"),
    ownerKeyHash: owner,
    title: input.title,
    summary: input.summary,
    details: input.details ?? null,
    locale: isLocale(input.locale) ? input.locale : "en",
    status: "pending",
    decisionNote: null,
    decidedAt: null,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + minutes * 60000).toISOString(),
    callbackUrl,
    callbackStatus: null,
    approverEmail: input.approverEmail ?? null,
    emailSent: false,
  };
  const url = (rt.origin ?? "") + "/approve/" + rec.token;
  if (rec.approverEmail) rec.emailSent = await sendApprovalEmail(rec.approverEmail, rec, url, deps.email);
  await store.create(rec);
  return { ...publicView(rec, rt.origin), token: rec.token };
}

export async function getApproval(input: { id: string }, rt: OperationRuntime) {
  const { store, owner } = requireOwner(rt);
  return publicView(await ownedRecord(store, owner, input.id), rt.origin);
}

export async function listApprovals(input: { status?: ApprovalStatus; limit?: number }, rt: OperationRuntime) {
  const { store, owner } = requireOwner(rt);
  let all = await store.listByOwner(owner);
  all = await Promise.all(all.map((r) => refreshExpiry(store, r)));
  if (input.status) all = all.filter((r) => r.status === input.status);
  all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  return { count: Math.min(all.length, limit), total: all.length, approvals: all.slice(0, limit).map((r) => publicView(r, rt.origin)) };
}

export async function cancelApproval(input: { id: string }, rt: OperationRuntime) {
  const { store, owner } = requireOwner(rt);
  const r = await ownedRecord(store, owner, input.id);
  if (r.status !== "pending") throw new ApiError(409, "approval_not_pending", "Only pending approvals can be canceled (current status: " + r.status + ")");
  const next = await store.decideIfPending(r.id, { status: "canceled", decidedAt: new Date().toISOString() });
  if (!next) throw new ApiError(409, "approval_not_pending", "Approval is no longer pending");
  return publicView(next, rt.origin);
}

// ---------------------------------------------------------------- public page
async function fireCallback(rec: ApprovalRecord, deps: ApprovalDeps): Promise<string> {
  if (!rec.callbackUrl) return "none";
  const guard = await checkCallbackUrl(rec.callbackUrl, deps.skipDnsCheck);
  if (guard) return "blocked: " + guard;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const f = deps.fetchImpl ?? fetch;
    const res = await f(rec.callbackUrl, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "eu-ai-toolkit-approvals/1.0" },
      redirect: "manual",
      signal: controller.signal,
      body: JSON.stringify({
        event: "approval.decided", id: rec.id, status: rec.status, decisionNote: rec.decisionNote ?? null,
        decidedAt: rec.decidedAt, title: rec.title, details: rec.details ?? null,
      }),
    });
    return "http_" + res.status;
  } catch (err) {
    return err instanceof Error && err.name === "AbortError" ? "timeout" : "error";
  } finally {
    clearTimeout(timer);
  }
}

function renderDetails(details: ApprovalRecord["details"]): string {
  if (details === null || details === undefined) return "";
  if (Array.isArray(details)) {
    return "<ul>" + details.map((d) => "<li>" + (typeof d === "object" ? "<pre>" + escapeHtml(JSON.stringify(d, null, 2)) + "</pre>" : escapeHtml(d)) + "</li>").join("") + "</ul>";
  }
  if (typeof details === "object") {
    return '<dl class="details">' + Object.entries(details).map(([k, v]) =>
      "<dt>" + escapeHtml(k) + "</dt><dd>" + (typeof v === "object" && v !== null ? "<pre>" + escapeHtml(JSON.stringify(v, null, 2)) + "</pre>" : escapeHtml(v)) + "</dd>").join("") + "</dl>";
  }
  return "<p>" + escapeHtml(details) + "</p>";
}

function fmtTime(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Vienna" }).format(new Date(iso)) + " (Europe/Vienna)";
  } catch { return iso; }
}

const PAGE_CSS = "body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:#f3f6fa;color:#14213d;line-height:1.5}" +
  ".card{max-width:560px;margin:24px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;box-shadow:0 4px 20px rgba(20,33,61,.06)}" +
  ".brand{font-weight:700;color:#1f4e79;margin-bottom:12px}.kicker{font-size:.85rem;color:#5b6b85;text-transform:uppercase;letter-spacing:.04em}" +
  "h1{font-size:1.5rem;margin:4px 0 12px}.summary{white-space:pre-wrap}" +
  "dl.details{display:grid;grid-template-columns:minmax(100px,35%) 1fr;gap:6px 12px;background:#f8fafc;border-radius:10px;padding:12px;margin:14px 0}" +
  "dt{color:#5b6b85}dd{margin:0;word-break:break-word}pre{margin:0;white-space:pre-wrap;font-size:.85rem}" +
  ".meta{font-size:.88rem;color:#5b6b85}textarea{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:10px;padding:10px;font:inherit;min-height:80px}" +
  ".actions{display:flex;gap:12px;margin-top:14px}.actions button{flex:1;padding:14px;border-radius:12px;border:0;font-size:1.05rem;font-weight:700;color:#fff;cursor:pointer}" +
  ".approve{background:#1e7f4f}.reject{background:#b42318}.status{display:inline-block;padding:6px 14px;border-radius:999px;font-weight:700;margin:8px 0}" +
  ".s-approved{background:#e3f5ea;color:#1e7f4f}.s-rejected{background:#fdecea;color:#b42318}.s-pending{background:#fff4e5;color:#9a5b00}.s-expired,.s-canceled{background:#eceff3;color:#4b5563}" +
  ".sec{font-size:.8rem;color:#6b7280;margin-top:18px}@media(max-width:480px){.card{margin:0;border-radius:0;min-height:100vh;border:0}.actions{flex-direction:column}}";

function htmlPage(locale: Locale, title: string, body: string, status = 200): Response {
  const html = '<!doctype html><html lang="' + locale + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow"><title>' + escapeHtml(title) + ' · EuroMCP</title><style>' + PAGE_CSS + "</style></head><body>" +
    '<main class="card"><div class="brand">EuroMCP</div>' + body + "</main></body></html>";
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

function statusBlock(rec: ApprovalRecord, L: (typeof APPROVAL_I18N)[Locale], message?: string): string {
  return (message ? "<p><strong>" + escapeHtml(message) + "</strong></p>" : "") +
    '<div class="status s-' + rec.status + '">' + escapeHtml(L[rec.status]) + "</div>" +
    (rec.decidedAt ? '<p class="meta">' + escapeHtml(L.decidedAt) + ": " + escapeHtml(fmtTime(rec.decidedAt, rec.locale)) + "</p>" : "") +
    (rec.decisionNote ? "<p><strong>" + escapeHtml(L.note) + ":</strong> " + escapeHtml(rec.decisionNote) + "</p>" : "");
}

function requestBlock(rec: ApprovalRecord, L: (typeof APPROVAL_I18N)[Locale]): string {
  const details = renderDetails(rec.details);
  return '<div class="kicker">' + escapeHtml(L.pageTitle) + "</div><h1>" + escapeHtml(rec.title) + '</h1><p class="summary">' + escapeHtml(rec.summary) + "</p>" +
    (details ? "<h3>" + escapeHtml(L.details) + "</h3>" + details : "") +
    '<p class="meta">' + escapeHtml(L.created) + ": " + escapeHtml(fmtTime(rec.createdAt, rec.locale)) + "<br>" + escapeHtml(L.expires) + ": " + escapeHtml(fmtTime(rec.expiresAt, rec.locale)) + "</p>";
}

function notFoundPage(): Response {
  return htmlPage("en", "Not found", "<h1>404</h1><p>" + escapeHtml(APPROVAL_I18N.en.notFound) + "</p>", 404);
}

export async function handleApprovalPage(req: Request, deps: ApprovalDeps): Promise<Response> {
  const url = new URL(req.url);
  const m = url.pathname.match(/^\/approve\/([A-Za-z0-9_-]{20,100})\/?$/);
  if (!m) return notFoundPage();
  const store = deps.approvals;
  let rec = await store.getByToken(m[1]!);
  if (!rec) return notFoundPage();
  rec = await refreshExpiry(store, rec);
  const L = APPROVAL_I18N[rec.locale] ?? APPROVAL_I18N.en;

  if (req.method === "GET" || req.method === "HEAD") {
    if (rec.status !== "pending") {
      return htmlPage(rec.locale, L.pageTitle, requestBlock(rec, L) + statusBlock(rec, L));
    }
    const form = '<form method="post"><label for="note"><strong>' + escapeHtml(L.comment) + '</strong></label><textarea id="note" name="note" maxlength="2000" placeholder="' + escapeHtml(L.commentPlaceholder) + '"></textarea>' +
      '<div class="actions"><button class="approve" type="submit" name="decision" value="approved">' + escapeHtml(L.approve) + '</button>' +
      '<button class="reject" type="submit" name="decision" value="rejected">' + escapeHtml(L.reject) + "</button></div></form>" +
      '<p class="sec">' + escapeHtml(L.security) + "</p>";
    return htmlPage(rec.locale, L.pageTitle, requestBlock(rec, L) + '<div class="status s-pending">' + escapeHtml(L.pending) + "</div>" + form);
  }

  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, POST" } });

  const ct = req.headers.get("content-type") ?? "";
  let decision = "";
  let note = "";
  if (ct.includes("application/json")) {
    const b = await req.json().catch(() => ({})) as any;
    decision = String(b.decision ?? ""); note = String(b.note ?? "");
  } else {
    const form = await req.formData().catch(() => null);
    decision = String(form?.get("decision") ?? ""); note = String(form?.get("note") ?? "");
  }
  if (decision !== "approved" && decision !== "rejected") {
    return htmlPage(rec.locale, L.pageTitle, requestBlock(rec, L) + "<p>decision must be approved or rejected</p>", 400);
  }
  if (rec.status !== "pending") {
    return htmlPage(rec.locale, L.pageTitle, requestBlock(rec, L) + statusBlock(rec, L, L.alreadyDecided), 409);
  }
  note = note.trim().slice(0, 2000);
  const decided = await store.decideIfPending(rec.id, { status: decision, decisionNote: note || null, decidedAt: new Date().toISOString() });
  if (!decided) {
    const fresh = (await store.getById(rec.id)) ?? rec;
    return htmlPage(fresh.locale, L.pageTitle, requestBlock(fresh, L) + statusBlock(fresh, L, L.alreadyDecided), 409);
  }
  if (decided.callbackUrl) {
    const cb = await fireCallback(decided, deps);
    decided.callbackStatus = cb;
    await store.save(decided);
  }
  return htmlPage(decided.locale, L.pageTitle, requestBlock(decided, L) + statusBlock(decided, L, L.thanks));
}
