import type { Locale } from "../../core/locales.js";
import { ApiError } from "../../core/errors.js";

/** Calendar date as "YYYY-MM-DD". All arithmetic is done in UTC to avoid TZ drift. */
export type ISODate = string;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface YMD { y: number; m: number; d: number }

export function parseISO(s: string): YMD {
  const m = ISO_RE.exec(s ?? "");
  if (!m) throw new ApiError(400, "invalid_date", `Invalid date "${s}", expected YYYY-MM-DD`);
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new ApiError(400, "invalid_date", `Invalid calendar date "${s}"`);
  }
  return { y, m: mo, d };
}

export function isValidISO(s: string): boolean {
  try { parseISO(s); return true; } catch { return false; }
}

export function fmt(y: number, m: number, d: number): ISODate {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function toDate(s: ISODate): Date {
  const { y, m, d } = parseISO(s);
  return new Date(Date.UTC(y, m - 1, d));
}

function fromDate(dt: Date): ISODate {
  return fmt(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(s: ISODate, n: number): ISODate {
  const dt = toDate(s);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fromDate(dt);
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Add calendar months, clamping to the end of the target month (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(s: ISODate, n: number): ISODate {
  const { y, m, d } = parseISO(s);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return fmt(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

/** 0 = Sunday ... 6 = Saturday */
export function weekday(s: ISODate): number {
  return toDate(s).getUTCDay();
}

export function isWeekend(s: ISODate): boolean {
  const w = weekday(s);
  return w === 0 || w === 6;
}

export function endOfMonth(s: ISODate): ISODate {
  const { y, m } = parseISO(s);
  return fmt(y, m, daysInMonth(y, m));
}

export function endOfQuarter(s: ISODate): ISODate {
  const { y, m } = parseISO(s);
  const qm = Math.ceil(m / 3) * 3;
  return fmt(y, qm, daysInMonth(y, qm));
}

export function compareISO(a: ISODate, b: ISODate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86400000);
}

const WEEKDAY_NAMES: Record<string, readonly string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  de: ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"],
  hu: ["vasárnap", "hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat"],
  fr: ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"],
  it: ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"],
  es: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
  ro: ["duminică", "luni", "marți", "miercuri", "joi", "vineri", "sâmbătă"],
  bg: ["неделя", "понеделник", "вторник", "сряда", "четвъртък", "петък", "събота"],
  cs: ["neděle", "pondělí", "úterý", "středa", "čtvrtek", "pátek", "sobota"],
  da: ["søndag", "mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag"],
  el: ["Κυριακή", "Δευτέρα", "Τρίτη", "Τετάρτη", "Πέμπτη", "Παρασκευή", "Σάββατο"],
  et: ["pühapäev", "esmaspäev", "teisipäev", "kolmapäev", "neljapäev", "reede", "laupäev"],
  fi: ["sunnuntai", "maanantai", "tiistai", "keskiviikko", "torstai", "perjantai", "lauantai"],
  ga: ["Dé Domhnaigh", "Dé Luain", "Dé Máirt", "Dé Céadaoin", "Déardaoin", "Dé hAoine", "Dé Sathairn"],
  hr: ["nedjelja", "ponedjeljak", "utorak", "srijeda", "četvrtak", "petak", "subota"],
  lt: ["sekmadienis", "pirmadienis", "antradienis", "trečiadienis", "ketvirtadienis", "penktadienis", "šeštadienis"],
  lv: ["svētdiena", "pirmdiena", "otrdiena", "trešdiena", "ceturtdiena", "piektdiena", "sestdiena"],
  mt: ["Il-Ħadd", "It-Tnejn", "It-Tlieta", "L-Erbgħa", "Il-Ħamis", "Il-Ġimgħa", "Is-Sibt"],
  nl: ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"],
  pl: ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"],
  pt: ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"],
  sk: ["nedeľa", "pondelok", "utorok", "streda", "štvrtok", "piatok", "sobota"],
  sl: ["nedelja", "ponedeljek", "torek", "sreda", "četrtek", "petek", "sobota"],
  sv: ["söndag", "måndag", "tisdag", "onsdag", "torsdag", "fredag", "lördag"],
};

export type Lang = Locale;

export function weekdayName(s: ISODate, lang: Lang = "en"): string {
  return (WEEKDAY_NAMES[lang] ?? WEEKDAY_NAMES.en!)[weekday(s)]!;
}

/** Gregorian Easter Sunday (Anonymous Gregorian / Meeus algorithm). */
export function easterSunday(year: number): ISODate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return fmt(year, month, day);
}
