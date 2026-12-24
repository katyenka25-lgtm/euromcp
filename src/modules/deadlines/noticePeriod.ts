import { ApiError } from "../../core/errors.js";
import {
  addDays, addMonths, daysInMonth, endOfMonth, endOfQuarter, fmt, parseISO, weekdayName, type ISODate,
} from "./dates.js";
import { adjustToBusinessDay, isBusinessDay } from "./businessDays.js";
import { normalizeCountry, normalizeRegion } from "./holidays.js";
import { NOTICE_I18N, periodText, type NoteKey } from "./i18n.js";
import { isLocale, type Locale } from "../../core/locales.js";

export type NoticeRule =
  | "at_angg_employer"
  | "at_angg_employee"
  | "at_abgb"
  | "at_b2b_end_of_month"
  | "at_b2b_end_of_quarter"
  | "de_bgb_622_employer"
  | "de_bgb_622_employee"
  | "de_end_of_month"
  | "de_15th_or_end_of_month"
  | "payment_deadline"
  | "custom";

export type Anchor = "none" | "end_of_month" | "end_of_quarter" | "fifteenth_or_end_of_month";

export interface NoticePeriodInput {
  rule: NoticeRule;
  /** Date on which the notice / invoice is received (Zugang). For payment_deadline: invoice date. */
  noticeDate: ISODate;
  /** Completed years of service (employment rules). */
  yearsOfService?: number;
  /** true if still within probation (Probezeit, max. 6 months for de_bgb_622). */
  probation?: boolean;
  /** Contractual / agreed notice length (B2B, custom, payment). */
  noticePeriod?: { value: number; unit: "days" | "weeks" | "months" };
  /** Override the termination anchor (custom rules). */
  anchor?: Anchor;
  /** Country whose holidays are used for business-day adjustment (default AT for at_*, DE for de_*, else AT). */
  country?: string;
  region?: string | null;
  /** If the last day for sending falls on a weekend/holiday, move it to the previous business day. */
  adjustToBusinessDay?: boolean;
  /** For payment_deadline: move a due date falling on a weekend/holiday to the next business day. */
  rollDueDateForward?: boolean;
  /** Language of the explanation (alias: locale). */
  language?: Locale;
  /** Language of the explanation: en | de | hu | fr | it | es | ro (default en). Takes precedence over language. */
  locale?: Locale;
}

export interface NoticePeriodResult {
  rule: NoticeRule;
  noticeDate: ISODate;
  noticePeriod: { value: number; unit: "days" | "weeks" | "months" };
  anchor: Anchor;
  /** Earliest date on which the period could end before applying the anchor. */
  earliestEndByPeriod: ISODate;
  /** Target date: end of contract / termination date / payment due date. */
  targetDate: ISODate;
  targetWeekday: string;
  /** Last date on which notice must be received to achieve targetDate (for payment_deadline: same as targetDate). */
  lastPossibleSendDate: ISODate;
  lastPossibleSendDateAdjusted?: ISODate;
  country: string;
  region: string | null;
  legalBasis: string;
  explanation: string;
  locale: Locale;
  warnings: string[];
}

type Period = { value: number; unit: "days" | "weeks" | "months" };

function addPeriod(date: ISODate, p: Period): ISODate {
  if (p.unit === "days") return addDays(date, p.value);
  if (p.unit === "weeks") return addDays(date, p.value * 7);
  return addMonths(date, p.value);
}

function subtractPeriod(date: ISODate, p: Period): ISODate {
  return addPeriod(date, { ...p, value: -p.value });
}

function nextAnchor(d: ISODate, anchor: Anchor): ISODate {
  const { y, m, dd } = (() => { const p = parseISO(d); return { y: p.y, m: p.m, dd: p.d }; })();
  switch (anchor) {
    case "none":
      return d;
    case "end_of_month":
      return endOfMonth(d);
    case "end_of_quarter":
      return endOfQuarter(d);
    case "fifteenth_or_end_of_month": {
      if (dd <= 15) return fmt(y, m, 15);
      return endOfMonth(d);
    }
  }
}

/** AngG § 20 (2): employer notice period by completed years of service. */
export function anggEmployerPeriod(years: number): Period {
  if (years < 2) return { value: 6, unit: "weeks" };
  if (years < 5) return { value: 2, unit: "months" };
  if (years < 15) return { value: 3, unit: "months" };
  if (years < 25) return { value: 4, unit: "months" };
  return { value: 5, unit: "months" };
}

/** § 1159 ABGB (since 1.10.2021) employer notice for workers: by completed years of service. */
export const abgbEmployerPeriod = anggEmployerPeriod;

/** § 622 (2) BGB employer notice by completed years of service. */
export function bgb622EmployerPeriod(years: number): { period: Period; anchor: Anchor } {
  if (years < 2) return { period: { value: 4, unit: "weeks" }, anchor: "fifteenth_or_end_of_month" };
  if (years < 5) return { period: { value: 1, unit: "months" }, anchor: "end_of_month" };
  if (years < 8) return { period: { value: 2, unit: "months" }, anchor: "end_of_month" };
  if (years < 10) return { period: { value: 3, unit: "months" }, anchor: "end_of_month" };
  if (years < 12) return { period: { value: 4, unit: "months" }, anchor: "end_of_month" };
  if (years < 15) return { period: { value: 5, unit: "months" }, anchor: "end_of_month" };
  if (years < 20) return { period: { value: 6, unit: "months" }, anchor: "end_of_month" };
  return { period: { value: 7, unit: "months" }, anchor: "end_of_month" };
}

interface RuleSpec { period: Period; anchor: Anchor; legalKey: string; noteKey?: NoteKey }

function resolveRule(input: NoticePeriodInput): RuleSpec {
  const years = input.yearsOfService ?? 0;
  if (years < 0 || !Number.isFinite(years)) throw new ApiError(400, "invalid_years_of_service", "yearsOfService must be >= 0");
  const agreed = input.noticePeriod;
  const requireAgreed = (rule: string): Period => {
    if (!agreed) throw new ApiError(400, "missing_notice_period", rule + " requires noticePeriod { value, unit }");
    if (!(agreed.value >= 0) || !Number.isInteger(agreed.value)) throw new ApiError(400, "invalid_notice_period", "noticePeriod.value must be a non-negative integer");
    return agreed;
  };
  switch (input.rule) {
    case "at_angg_employer": {
      const anchor: Anchor = input.anchor === "end_of_month" ? "end_of_month" : "end_of_quarter";
      return {
        period: anggEmployerPeriod(years), anchor, legalKey: "at_angg_employer",
        noteKey: anchor === "end_of_quarter" ? "anggQuarter" : "anggMonth",
      };
    }
    case "at_angg_employee":
      return { period: agreed ?? { value: 1, unit: "months" }, anchor: "end_of_month", legalKey: "at_angg_employee", noteKey: "anggEmployee" };
    case "at_abgb": {
      const anchor: Anchor = input.anchor ?? "end_of_quarter";
      return { period: agreed ?? abgbEmployerPeriod(years), anchor, legalKey: "at_abgb", noteKey: "abgb" };
    }
    case "at_b2b_end_of_month":
      return { period: requireAgreed(input.rule), anchor: "end_of_month", legalKey: "at_b2b_end_of_month" };
    case "at_b2b_end_of_quarter":
      return { period: requireAgreed(input.rule), anchor: "end_of_quarter", legalKey: "at_b2b_end_of_quarter" };
    case "de_bgb_622_employer": {
      if (input.probation) return { period: { value: 2, unit: "weeks" }, anchor: "none", legalKey: "probation", noteKey: "probation" };
      const r = bgb622EmployerPeriod(years);
      return { period: r.period, anchor: r.anchor, legalKey: "de_bgb_622_employer" };
    }
    case "de_bgb_622_employee":
      if (input.probation) return { period: { value: 2, unit: "weeks" }, anchor: "none", legalKey: "probation", noteKey: "probation" };
      return { period: agreed ?? { value: 4, unit: "weeks" }, anchor: "fifteenth_or_end_of_month", legalKey: "de_bgb_622_employee", noteKey: "bgbEmployee" };
    case "de_end_of_month":
      return { period: requireAgreed(input.rule), anchor: "end_of_month", legalKey: "de_end_of_month" };
    case "de_15th_or_end_of_month":
      return { period: requireAgreed(input.rule), anchor: "fifteenth_or_end_of_month", legalKey: "de_15th_or_end_of_month" };
    case "payment_deadline":
      return { period: requireAgreed(input.rule), anchor: "none", legalKey: "payment_deadline" };
    case "custom":
      return { period: requireAgreed(input.rule), anchor: input.anchor ?? "none", legalKey: "custom" };
  }
}

/**
 * Last day on which notice can be received so that the termination is still effective on the given target.
 * Computed as target - period, then corrected for month-end clamping and anchor rounding.
 */
function lastSendForTarget(target: ISODate, period: Period, anchor: Anchor): ISODate {
  let send = subtractPeriod(target, period);
  let guard = 0;
  while (nextAnchor(addPeriod(send, period), anchor) > target && guard++ < 400) send = addDays(send, -1);
  guard = 0;
  while (nextAnchor(addPeriod(addDays(send, 1), period), anchor) <= target && guard++ < 400) send = addDays(send, 1);
  return send;
}

export function calculateNoticePeriod(input: NoticePeriodInput): NoticePeriodResult {
  parseISO(input.noticeDate);
  const spec = resolveRule(input);
  const defaultCountry = input.rule.startsWith("de_") ? "DE" : "AT";
  const country = normalizeCountry(input.country ?? defaultCountry);
  const region = normalizeRegion(country, input.region);
  const warnings: string[] = [];
  const requested = input.locale ?? input.language;
  const lang: Locale = isLocale(requested) ? requested : "en";
  const L = NOTICE_I18N[lang];

  const earliest = addPeriod(input.noticeDate, spec.period);
  let target = nextAnchor(earliest, spec.anchor);

  if (input.rule === "payment_deadline" && input.rollDueDateForward) {
    const adj = adjustToBusinessDay(target, country, region, "next");
    if (adj.adjusted) {
      warnings.push(L.dueRolled(target, adj.date));
      target = adj.date;
    }
  }

  const lastSend = input.rule === "payment_deadline" ? target : lastSendForTarget(target, spec.period, spec.anchor);
  let lastSendAdjusted: ISODate | undefined;
  if (input.adjustToBusinessDay) {
    const adj = adjustToBusinessDay(lastSend, country, region, "previous");
    lastSendAdjusted = adj.date;
    if (adj.adjusted) {
      const info = isBusinessDay(lastSend, country, region);
      warnings.push(L.sendAdjust(lastSend, info.isHoliday ? "holiday" : "weekend", adj.date));
    }
  }

  const p = spec.period;
  const pTxt = periodText(p, lang);
  const note = spec.noteKey ? " " + L.notes[spec.noteKey] : "";
  const wd = weekdayName(target, lang);
  const explanation = input.rule === "payment_deadline"
    ? L.payment(pTxt, input.noticeDate, target, wd)
    : L.notice(pTxt, L.anchor[spec.anchor], input.noticeDate, earliest, target, wd, lastSend) + note;

  if (input.rule.startsWith("at_angg") || input.rule.startsWith("de_bgb") || input.rule === "at_abgb") {
    warnings.push(L.statutory);
  }

  return {
    rule: input.rule,
    noticeDate: input.noticeDate,
    noticePeriod: p,
    anchor: spec.anchor,
    earliestEndByPeriod: earliest,
    targetDate: target,
    targetWeekday: weekdayName(target, lang),
    locale: lang,
    lastPossibleSendDate: lastSend,
    ...(lastSendAdjusted ? { lastPossibleSendDateAdjusted: lastSendAdjusted } : {}),
    country,
    region: region ?? null,
    legalBasis: L.legal[spec.legalKey] ?? spec.legalKey,
    explanation,
    warnings,
  };
}
