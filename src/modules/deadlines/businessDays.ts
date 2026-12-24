import { ApiError } from "../../core/errors.js";
import { addDays, diffDays, isWeekend, parseISO, weekdayName, type ISODate } from "./dates.js";
import { holidaysOn, normalizeCountry, normalizeRegion, type Holiday } from "./holidays.js";

export interface BusinessDayOptions {
  /** Treat Saturdays as business days (default false). */
  saturdayIsBusinessDay?: boolean;
  /** Treat Sundays as business days (default false). */
  sundayIsBusinessDay?: boolean;
}

export interface BusinessDayInfo {
  date: ISODate;
  country: string;
  region: string | null;
  weekday: string;
  isWeekend: boolean;
  isHoliday: boolean;
  holidays: Holiday[];
  isBusinessDay: boolean;
}

function isWeekendFor(date: ISODate, opts: BusinessDayOptions): boolean {
  const w = new Date(date + "T00:00:00Z").getUTCDay();
  if (w === 6) return !opts.saturdayIsBusinessDay;
  if (w === 0) return !opts.sundayIsBusinessDay;
  return false;
}

export function isBusinessDay(date: ISODate, country: string, region?: string | null, opts: BusinessDayOptions = {}): BusinessDayInfo {
  parseISO(date);
  const { country: c, region: r, holidays } = holidaysOn(date, country, region);
  const weekend = isWeekendFor(date, opts);
  return {
    date, country: c, region: r ?? null,
    weekday: weekdayName(date),
    isWeekend: isWeekend(date),
    isHoliday: holidays.length > 0,
    holidays,
    isBusinessDay: !weekend && holidays.length === 0,
  };
}

export interface AddBusinessDaysResult {
  startDate: ISODate;
  businessDays: number;
  resultDate: ISODate;
  resultWeekday: string;
  country: string;
  region: string | null;
  skippedNonBusinessDays: ISODate[];
  calendarDays: number;
}

/**
 * Add (or subtract, if negative) business days. The start date itself is not counted;
 * counting begins on the following day. 0 returns the start date unchanged.
 */
export function addBusinessDays(
  startDate: ISODate, businessDays: number, country: string, region?: string | null, opts: BusinessDayOptions = {},
): AddBusinessDaysResult {
  parseISO(startDate);
  const c = normalizeCountry(country);
  const r = normalizeRegion(c, region);
  if (!Number.isInteger(businessDays) || Math.abs(businessDays) > 3660) {
    throw new ApiError(400, "invalid_business_days", "businessDays must be an integer between -3660 and 3660");
  }
  const step = businessDays < 0 ? -1 : 1;
  let remaining = Math.abs(businessDays);
  let cur = startDate;
  const skipped: ISODate[] = [];
  while (remaining > 0) {
    cur = addDays(cur, step);
    if (isBusinessDay(cur, c, r, opts).isBusinessDay) remaining--;
    else skipped.push(cur);
  }
  return {
    startDate, businessDays, resultDate: cur, resultWeekday: weekdayName(cur),
    country: c, region: r ?? null, skippedNonBusinessDays: skipped, calendarDays: diffDays(startDate, cur),
  };
}

/** Move to the previous (or next) business day if the date is not one; otherwise unchanged. */
export function adjustToBusinessDay(
  date: ISODate, country: string, region: string | null | undefined, direction: "previous" | "next", opts: BusinessDayOptions = {},
): { date: ISODate; adjusted: boolean } {
  let cur = date;
  let guard = 0;
  while (!isBusinessDay(cur, country, region, opts).isBusinessDay) {
    cur = addDays(cur, direction === "previous" ? -1 : 1);
    if (++guard > 30) throw new ApiError(500, "adjust_failed", "Could not find a business day nearby");
  }
  return { date: cur, adjusted: cur !== date };
}

export interface BusinessDaysBetweenResult {
  startDate: ISODate; endDate: ISODate; country: string; region: string | null;
  businessDays: number; calendarDays: number; inclusive: boolean;
}

/** Count business days in (start, end] by default; inclusive counts both ends. Negative if end < start. */
export function businessDaysBetween(
  startDate: ISODate, endDate: ISODate, country: string, region?: string | null, inclusive = false, opts: BusinessDayOptions = {},
): BusinessDaysBetweenResult {
  parseISO(startDate); parseISO(endDate);
  const c = normalizeCountry(country);
  const r = normalizeRegion(c, region);
  const sign = endDate < startDate ? -1 : 1;
  const [from, to] = sign === 1 ? [startDate, endDate] : [endDate, startDate];
  let count = 0;
  let cur = inclusive ? from : addDays(from, 1);
  let guard = 0;
  while (cur <= to) {
    if (isBusinessDay(cur, c, r, opts).isBusinessDay) count++;
    cur = addDays(cur, 1);
    if (++guard > 40000) break;
  }
  return { startDate, endDate, country: c, region: r ?? null, businessDays: count * sign, calendarDays: diffDays(startDate, endDate), inclusive };
}
