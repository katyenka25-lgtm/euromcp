import { describe, expect, it } from "vitest";
import { easterSunday } from "../src/modules/deadlines/dates.js";
import { bussUndBettag, listHolidays, AT_REGIONS, DE_REGIONS } from "../src/modules/deadlines/holidays.js";
import { addBusinessDays, businessDaysBetween, isBusinessDay } from "../src/modules/deadlines/businessDays.js";
import { calculateNoticePeriod } from "../src/modules/deadlines/noticePeriod.js";

const dates = (hs: { date: string }[]) => hs.map((h) => h.date);

describe("Easter / Computus", () => {
  it("matches known Easter Sundays", () => {
    expect(easterSunday(2024)).toBe("2024-03-31");
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(easterSunday(2038)).toBe("2038-04-25");
  });
  it("Buß- und Bettag is the Wednesday before 23 November", () => {
    expect(bussUndBettag(2026)).toBe("2026-11-18");
    expect(bussUndBettag(2025)).toBe("2025-11-19");
  });
});

describe("Holidays", () => {
  it("Austria national holidays 2026", () => {
    const r = listHolidays("AT", 2026);
    expect(r.holidays.length).toBe(13);
    expect(dates(r.holidays)).toContain("2026-06-04"); // Corpus Christi
    expect(dates(r.holidays)).toContain("2026-12-08");
    expect(r.regionalHolidays!.length).toBe(6);
  });

  it("Austria regional holidays for all 9 Bundesländer", () => {
    expect(AT_REGIONS.length).toBe(9);
    const has = (region: string, date: string) => dates(listHolidays("AT", 2026, region).holidays).includes(date);
    expect(has("W", "2026-11-15")).toBe(true); // Leopoldi
    expect(has("NÖ", "2026-11-15")).toBe(true);
    expect(has("ST", "2026-11-15")).toBe(false);
    expect(has("OÖ", "2026-05-04")).toBe(true); // Florian
    expect(has("S", "2026-09-24")).toBe(true); // Rupert
    expect(has("K", "2026-10-10")).toBe(true);
    expect(has("K", "2026-03-19")).toBe(true); // Josef
    expect(has("T", "2026-03-19")).toBe(true);
    expect(has("V", "2026-03-19")).toBe(true);
    expect(has("B", "2026-11-11")).toBe(true); // Martin
    expect(has("W", "2026-11-11")).toBe(false);
    // aliases
    expect(listHolidays("at", 2026, "AT-9").region).toBe("W");
    expect(listHolidays("AT", 2026, "Oberösterreich").region).toBe("OÖ");
    expect(listHolidays("AT", 2026, "noe").region).toBe("NÖ");
  });

  it("Germany national + regional holidays for all 16 Bundesländer", () => {
    expect(DE_REGIONS.length).toBe(16);
    const nat = listHolidays("DE", 2026);
    expect(nat.holidays.length).toBe(9);
    expect(dates(nat.holidays)).toContain("2026-04-03"); // Karfreitag
    const has = (region: string, date: string) => dates(listHolidays("DE", 2026, region).holidays).includes(date);
    expect(has("BY", "2026-01-06")).toBe(true);
    expect(has("NW", "2026-01-06")).toBe(false);
    expect(has("BE", "2026-03-08")).toBe(true);
    expect(has("NW", "2026-06-04")).toBe(true); // Fronleichnam
    expect(has("BE", "2026-06-04")).toBe(false);
    expect(has("SL", "2026-08-15")).toBe(true);
    expect(has("TH", "2026-09-20")).toBe(true);
    expect(has("SN", "2026-10-31")).toBe(true);
    expect(has("BY", "2026-10-31")).toBe(false);
    expect(has("BY", "2026-11-01")).toBe(true);
    expect(has("SN", "2026-11-18")).toBe(true); // Buß- und Bettag
    expect(has("BW", "2026-11-18")).toBe(false);
    for (const r of DE_REGIONS) expect(listHolidays("DE", 2026, r.code).holidays.length).toBeGreaterThanOrEqual(9);
  });

  it("other EU countries", () => {
    expect(dates(listHolidays("HU", 2026).holidays)).toEqual(expect.arrayContaining(["2026-03-15", "2026-04-03", "2026-04-06", "2026-08-20", "2026-10-23"]));
    expect(dates(listHolidays("FR", 2026).holidays)).toContain("2026-07-14");
    expect(dates(listHolidays("FR", 2026, "67").holidays)).toContain("2026-12-26");
    expect(dates(listHolidays("IT", 2026).holidays)).toContain("2026-06-02");
    expect(dates(listHolidays("NL", 2026).holidays)).toContain("2026-04-27");
    expect(dates(listHolidays("ES", 2026).holidays)).toContain("2026-10-12");
    expect(dates(listHolidays("PL", 2026).holidays)).toContain("2026-06-04");
    expect(dates(listHolidays("CZ", 2026).holidays)).toContain("2026-12-24");
    expect(dates(listHolidays("SK", 2026).holidays)).toContain("2026-09-15");
  });

  it("rejects unsupported country/region/year", () => {
    expect(() => listHolidays("US", 2026)).toThrow(/Unsupported country/);
    expect(() => listHolidays("AT", 2026, "XX")).toThrow(/Unknown region/);
    expect(() => listHolidays("HU", 2026, "BP")).toThrow(/no regional/);
    expect(() => listHolidays("AT", 1500)).toThrow(/year/);
  });
});

describe("Business days", () => {
  it("isBusinessDay respects weekends and regional holidays", () => {
    expect(isBusinessDay("2026-12-24", "AT").isBusinessDay).toBe(true);
    expect(isBusinessDay("2026-12-25", "AT").isBusinessDay).toBe(false);
    expect(isBusinessDay("2026-12-26", "AT").weekday).toBe("Saturday");
    expect(isBusinessDay("2026-11-15", "AT", "W").isHoliday).toBe(true); // Leopolditag on Sunday
    expect(isBusinessDay("2026-05-04", "AT", "OÖ").isBusinessDay).toBe(false); // Monday, Florian
    expect(isBusinessDay("2026-05-04", "AT", "W").isBusinessDay).toBe(true);
    expect(isBusinessDay("2026-05-04", "AT").isBusinessDay).toBe(true); // national only without region
    expect(isBusinessDay("2026-10-31", "DE", "SN").isBusinessDay).toBe(false);
    expect(isBusinessDay("2026-10-31", "DE", "BY").isBusinessDay).toBe(false); // Saturday
    expect(isBusinessDay("2026-03-08", "DE", "BE").weekday).toBe("Sunday");
    expect(() => isBusinessDay("2026-02-30", "AT")).toThrow(/Invalid calendar date/);
  });

  it("addBusinessDays skips weekends and holidays", () => {
    // Fri 2026-12-18 + 1 -> Mon 21
    expect(addBusinessDays("2026-12-18", 1, "AT").resultDate).toBe("2026-12-21");
    // Wed 2026-12-23 + 2 -> skip 24? 24 is business day; 25 holiday, 26/27 weekend -> 28
    expect(addBusinessDays("2026-12-23", 2, "AT").resultDate).toBe("2026-12-28");
    // across Easter 2026: Thu 2026-04-02 + 1 in DE skips Good Friday + weekend -> Tue 7 Apr (Mon 6 is Easter Monday)
    expect(addBusinessDays("2026-04-02", 1, "DE").resultDate).toBe("2026-04-07");
    // negative
    expect(addBusinessDays("2026-12-28", -1, "AT").resultDate).toBe("2026-12-24");
    expect(addBusinessDays("2026-12-28", 0, "AT").resultDate).toBe("2026-12-28");
    // regional: Fri 2026-05-01 + 1 in OÖ skips weekend and Florian (Mon 4 May) -> Tue 5 May; in Wien -> Mon 4 May
    expect(addBusinessDays("2026-05-01", 1, "AT", "OÖ").resultDate).toBe("2026-05-05");
    expect(addBusinessDays("2026-05-01", 1, "AT", "W").resultDate).toBe("2026-05-04");
  });

  it("businessDaysBetween counts correctly", () => {
    expect(businessDaysBetween("2026-12-21", "2026-12-28", "AT").businessDays).toBe(4); // 22,23,24,28 (25 holiday, 26/27 weekend)
    expect(businessDaysBetween("2026-12-28", "2026-12-21", "AT").businessDays).toBe(-4);
  });
});

describe("Notice periods", () => {
  it("AT AngG employer < 2 years: 6 weeks to quarter end", () => {
    const r = calculateNoticePeriod({ rule: "at_angg_employer", noticeDate: "2026-02-10", yearsOfService: 1 });
    expect(r.noticePeriod).toEqual({ value: 6, unit: "weeks" });
    expect(r.earliestEndByPeriod).toBe("2026-03-24");
    expect(r.targetDate).toBe("2026-03-31");
    // last receipt for 31 Mar: 31 Mar - 6 weeks = 17 Feb
    expect(r.lastPossibleSendDate).toBe("2026-02-17");
  });

  it("AT AngG employer: period runs past quarter end -> next quarter", () => {
    const r = calculateNoticePeriod({ rule: "at_angg_employer", noticeDate: "2026-02-20", yearsOfService: 0 });
    expect(r.earliestEndByPeriod).toBe("2026-04-03");
    expect(r.targetDate).toBe("2026-06-30");
    expect(r.lastPossibleSendDate).toBe("2026-05-19");
  });

  it("AT AngG employer tenure steps and agreed month-end", () => {
    expect(calculateNoticePeriod({ rule: "at_angg_employer", noticeDate: "2026-01-15", yearsOfService: 3 }).noticePeriod).toEqual({ value: 2, unit: "months" });
    expect(calculateNoticePeriod({ rule: "at_angg_employer", noticeDate: "2026-01-15", yearsOfService: 10 }).noticePeriod).toEqual({ value: 3, unit: "months" });
    expect(calculateNoticePeriod({ rule: "at_angg_employer", noticeDate: "2026-01-15", yearsOfService: 20 }).noticePeriod).toEqual({ value: 4, unit: "months" });
    expect(calculateNoticePeriod({ rule: "at_angg_employer", noticeDate: "2026-01-15", yearsOfService: 30 }).noticePeriod).toEqual({ value: 5, unit: "months" });
    const m = calculateNoticePeriod({ rule: "at_angg_employer", noticeDate: "2026-01-15", yearsOfService: 3, anchor: "end_of_month" });
    expect(m.targetDate).toBe("2026-03-31");
  });

  it("AT AngG employee resignation: 1 month to end of month", () => {
    const r = calculateNoticePeriod({ rule: "at_angg_employee", noticeDate: "2026-03-10" });
    expect(r.targetDate).toBe("2026-04-30");
    expect(r.lastPossibleSendDate).toBe("2026-03-31");
    const e = calculateNoticePeriod({ rule: "at_angg_employee", noticeDate: "2026-03-31" });
    expect(e.targetDate).toBe("2026-04-30");
  });

  it("AT B2B end of quarter / end of month", () => {
    const q = calculateNoticePeriod({ rule: "at_b2b_end_of_quarter", noticeDate: "2026-05-10", noticePeriod: { value: 3, unit: "months" } });
    expect(q.earliestEndByPeriod).toBe("2026-08-10");
    expect(q.targetDate).toBe("2026-09-30");
    const m = calculateNoticePeriod({ rule: "at_b2b_end_of_month", noticeDate: "2026-11-30", noticePeriod: { value: 3, unit: "months" } });
    expect(m.earliestEndByPeriod).toBe("2027-02-28");
    expect(m.targetDate).toBe("2027-02-28");
    expect(() => calculateNoticePeriod({ rule: "at_b2b_end_of_month", noticeDate: "2026-11-30" })).toThrow(/requires noticePeriod/);
  });

  it("DE § 622 BGB employee: 4 weeks to 15th or end of month", () => {
    const a = calculateNoticePeriod({ rule: "de_bgb_622_employee", noticeDate: "2026-03-02" });
    expect(a.earliestEndByPeriod).toBe("2026-03-30");
    expect(a.targetDate).toBe("2026-03-31");
    const b = calculateNoticePeriod({ rule: "de_bgb_622_employee", noticeDate: "2026-02-10" });
    expect(b.earliestEndByPeriod).toBe("2026-03-10");
    expect(b.targetDate).toBe("2026-03-15");
    expect(b.lastPossibleSendDate).toBe("2026-02-15");
    const c = calculateNoticePeriod({ rule: "de_bgb_622_employee", noticeDate: "2026-02-16" });
    expect(c.targetDate).toBe("2026-03-31");
  });

  it("DE § 622 BGB employer by tenure + probation", () => {
    const a = calculateNoticePeriod({ rule: "de_bgb_622_employer", noticeDate: "2026-02-10", yearsOfService: 1 });
    expect(a.noticePeriod).toEqual({ value: 4, unit: "weeks" });
    expect(a.targetDate).toBe("2026-03-15");
    const b = calculateNoticePeriod({ rule: "de_bgb_622_employer", noticeDate: "2026-01-20", yearsOfService: 6 });
    expect(b.noticePeriod).toEqual({ value: 2, unit: "months" });
    expect(b.targetDate).toBe("2026-03-31");
    const c = calculateNoticePeriod({ rule: "de_bgb_622_employer", noticeDate: "2026-01-20", yearsOfService: 25 });
    expect(c.noticePeriod).toEqual({ value: 7, unit: "months" });
    expect(c.targetDate).toBe("2026-08-31");
    const p = calculateNoticePeriod({ rule: "de_bgb_622_employer", noticeDate: "2026-01-20", probation: true });
    expect(p.targetDate).toBe("2026-02-03");
  });

  it("adjusts last send date to previous business day and supports hu/de explanation", () => {
    // last send for target 2026-03-31 with 1 month = 2026-02-28 (Saturday)
    const r = calculateNoticePeriod({ rule: "at_angg_employee", noticeDate: "2026-01-10", adjustToBusinessDay: true, language: "hu" });
    expect(r.targetDate).toBe("2026-02-28");
    expect(r.lastPossibleSendDate).toBe("2026-01-31"); // Saturday
    expect(r.lastPossibleSendDateAdjusted).toBe("2026-01-30");
    expect(r.explanation).toMatch(/Felmondási idő/);
    const d = calculateNoticePeriod({ rule: "de_bgb_622_employee", noticeDate: "2026-01-10", language: "de" });
    expect(d.explanation).toMatch(/Kündigungsfrist/);
    expect(d.country).toBe("DE");
  });

  it("payment deadline", () => {
    const r = calculateNoticePeriod({ rule: "payment_deadline", noticeDate: "2026-12-01", noticePeriod: { value: 30, unit: "days" } });
    expect(r.targetDate).toBe("2026-12-31");
    // 2026-05-01 is Friday holiday; 14 days from 2026-04-17 = 2026-05-01
    const f = calculateNoticePeriod({ rule: "payment_deadline", noticeDate: "2026-04-17", noticePeriod: { value: 14, unit: "days" }, rollDueDateForward: true, country: "AT" });
    expect(f.targetDate).toBe("2026-05-04");
  });
});
