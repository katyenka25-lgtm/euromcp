import { ApiError } from "../../core/errors.js";
import { addDays, easterSunday, fmt, parseISO, weekday, type ISODate } from "./dates.js";

export interface Holiday {
  date: ISODate;
  name: string;
  localName: string;
  /** "national" or list of region codes where the holiday applies */
  scope: "national" | string[];
  /** informational note, e.g. partial applicability */
  note?: string;
}

export interface RegionInfo { code: string; name: string }

export interface CountryInfo {
  code: string;
  name: string;
  regions?: RegionInfo[];
}

export const AT_REGIONS: RegionInfo[] = [
  { code: "B", name: "Burgenland" },
  { code: "K", name: "Kärnten" },
  { code: "NÖ", name: "Niederösterreich" },
  { code: "OÖ", name: "Oberösterreich" },
  { code: "S", name: "Salzburg" },
  { code: "ST", name: "Steiermark" },
  { code: "T", name: "Tirol" },
  { code: "V", name: "Vorarlberg" },
  { code: "W", name: "Wien" },
];

export const DE_REGIONS: RegionInfo[] = [
  { code: "BW", name: "Baden-Württemberg" },
  { code: "BY", name: "Bayern" },
  { code: "BE", name: "Berlin" },
  { code: "BB", name: "Brandenburg" },
  { code: "HB", name: "Bremen" },
  { code: "HH", name: "Hamburg" },
  { code: "HE", name: "Hessen" },
  { code: "MV", name: "Mecklenburg-Vorpommern" },
  { code: "NI", name: "Niedersachsen" },
  { code: "NW", name: "Nordrhein-Westfalen" },
  { code: "RP", name: "Rheinland-Pfalz" },
  { code: "SL", name: "Saarland" },
  { code: "SN", name: "Sachsen" },
  { code: "ST", name: "Sachsen-Anhalt" },
  { code: "SH", name: "Schleswig-Holstein" },
  { code: "TH", name: "Thüringen" },
];

export const SUPPORTED_COUNTRIES: CountryInfo[] = [
  { code: "AT", name: "Austria", regions: AT_REGIONS },
  { code: "DE", name: "Germany", regions: DE_REGIONS },
  { code: "HU", name: "Hungary" },
  { code: "FR", name: "France", regions: [{ code: "57", name: "Moselle" }, { code: "67", name: "Bas-Rhin" }, { code: "68", name: "Haut-Rhin" }] },
  { code: "IT", name: "Italy" },
  { code: "NL", name: "Netherlands" },
  { code: "ES", name: "Spain" },
  { code: "PL", name: "Poland" },
  { code: "CZ", name: "Czechia" },
  { code: "SK", name: "Slovakia" },
];

const AT_ALIASES: Record<string, string> = {
  B: "B", BURGENLAND: "B", "1": "B",
  K: "K", KAERNTEN: "K", "KÄRNTEN": "K", CARINTHIA: "K", "2": "K",
  NOE: "NÖ", "NÖ": "NÖ", NIEDEROESTERREICH: "NÖ", "NIEDERÖSTERREICH": "NÖ", "3": "NÖ",
  OOE: "OÖ", "OÖ": "OÖ", OBEROESTERREICH: "OÖ", "OBERÖSTERREICH": "OÖ", "4": "OÖ",
  S: "S", SALZBURG: "S", SB: "S", "5": "S",
  ST: "ST", STEIERMARK: "ST", STYRIA: "ST", STM: "ST", "6": "ST",
  T: "T", TIROL: "T", TYROL: "T", "7": "T",
  V: "V", VORARLBERG: "V", VB: "V", "8": "V",
  W: "W", WIEN: "W", VIENNA: "W", "9": "W",
};

const DE_ALIASES: Record<string, string> = Object.fromEntries(
  DE_REGIONS.flatMap((r) => [[r.code, r.code], [r.name.toUpperCase(), r.code]]),
);
Object.assign(DE_ALIASES, {
  BAVARIA: "BY", "BADEN-WUERTTEMBERG": "BW", SAXONY: "SN", THUERINGEN: "TH",
  NORDRHEINWESTFALEN: "NW", NRW: "NW",
});

const FR_ALIASES: Record<string, string> = {
  "57": "57", MOSELLE: "57", "67": "67", "BAS-RHIN": "67", "68": "68", "HAUT-RHIN": "68", ALSACE: "67",
};

/** Normalise and validate a country code. */
export function normalizeCountry(country: string): string {
  const c = (country ?? "").trim().toUpperCase();
  if (!SUPPORTED_COUNTRIES.some((x) => x.code === c)) {
    throw new ApiError(400, "unsupported_country", "Unsupported country \"" + country + "\". Supported: " + SUPPORTED_COUNTRIES.map((x) => x.code).join(", "));
  }
  return c;
}

/** Normalise a region for a country; returns undefined when no region given. Throws on unknown region. */
export function normalizeRegion(country: string, region?: string | null): string | undefined {
  if (region === undefined || region === null || region.trim() === "") return undefined;
  let r = region.trim().toUpperCase();
  if (r.startsWith(country + "-")) r = r.slice(country.length + 1);
  const table = country === "AT" ? AT_ALIASES : country === "DE" ? DE_ALIASES : country === "FR" ? FR_ALIASES : undefined;
  const info = SUPPORTED_COUNTRIES.find((x) => x.code === country);
  if (!table || !info?.regions) {
    throw new ApiError(400, "unsupported_region", "Country " + country + " has no regional holiday subdivisions in this API");
  }
  const code = table[r];
  if (!code) {
    throw new ApiError(400, "unknown_region", "Unknown region \"" + region + "\" for " + country + ". Valid: " + info.regions.map((x) => x.code).join(", "));
  }
  return code;
}

type H = Holiday;
const nat = (date: ISODate, name: string, localName: string, note?: string): H => ({ date, name, localName, scope: "national", ...(note ? { note } : {}) });
const reg = (date: ISODate, name: string, localName: string, regions: string[], note?: string): H => ({ date, name, localName, scope: regions, ...(note ? { note } : {}) });

function austria(year: number): H[] {
  const e = easterSunday(year);
  return [
    nat(fmt(year, 1, 1), "New Year's Day", "Neujahr"),
    nat(fmt(year, 1, 6), "Epiphany", "Heilige Drei Könige"),
    nat(addDays(e, 1), "Easter Monday", "Ostermontag"),
    nat(fmt(year, 5, 1), "Labour Day", "Staatsfeiertag"),
    nat(addDays(e, 39), "Ascension Day", "Christi Himmelfahrt"),
    nat(addDays(e, 50), "Whit Monday", "Pfingstmontag"),
    nat(addDays(e, 60), "Corpus Christi", "Fronleichnam"),
    nat(fmt(year, 8, 15), "Assumption Day", "Mariä Himmelfahrt"),
    nat(fmt(year, 10, 26), "National Day", "Nationalfeiertag"),
    nat(fmt(year, 11, 1), "All Saints' Day", "Allerheiligen"),
    nat(fmt(year, 12, 8), "Immaculate Conception", "Mariä Empfängnis"),
    nat(fmt(year, 12, 25), "Christmas Day", "Christtag"),
    nat(fmt(year, 12, 26), "St. Stephen's Day", "Stefanitag"),
    reg(fmt(year, 3, 19), "St. Joseph's Day", "Josefitag", ["K", "ST", "T", "V"]),
    reg(fmt(year, 5, 4), "St. Florian's Day", "Florianitag", ["OÖ"]),
    reg(fmt(year, 9, 24), "St. Rupert's Day", "Rupertitag", ["S"]),
    reg(fmt(year, 10, 10), "Carinthian Plebiscite Day", "Tag der Volksabstimmung", ["K"]),
    reg(fmt(year, 11, 11), "St. Martin's Day", "Martinstag", ["B"]),
    reg(fmt(year, 11, 15), "St. Leopold's Day", "Leopolditag", ["NÖ", "W"]),
  ];
}

/** Buß- und Bettag: the Wednesday before 23 November. */
export function bussUndBettag(year: number): ISODate {
  let d = addDays(fmt(year, 11, 23), -1);
  while (weekday(d) !== 3) d = addDays(d, -1);
  return d;
}

function germany(year: number): H[] {
  const e = easterSunday(year);
  return [
    nat(fmt(year, 1, 1), "New Year's Day", "Neujahr"),
    nat(addDays(e, -2), "Good Friday", "Karfreitag"),
    nat(addDays(e, 1), "Easter Monday", "Ostermontag"),
    nat(fmt(year, 5, 1), "Labour Day", "Tag der Arbeit"),
    nat(addDays(e, 39), "Ascension Day", "Christi Himmelfahrt"),
    nat(addDays(e, 50), "Whit Monday", "Pfingstmontag"),
    nat(fmt(year, 10, 3), "German Unity Day", "Tag der Deutschen Einheit"),
    nat(fmt(year, 12, 25), "Christmas Day", "1. Weihnachtstag"),
    nat(fmt(year, 12, 26), "St. Stephen's Day", "2. Weihnachtstag"),
    reg(fmt(year, 1, 6), "Epiphany", "Heilige Drei Könige", ["BW", "BY", "ST"]),
    reg(fmt(year, 3, 8), "International Women's Day", "Internationaler Frauentag", ["BE", "MV"]),
    reg(addDays(e, 60), "Corpus Christi", "Fronleichnam", ["BW", "BY", "HE", "NW", "RP", "SL"], "Also a holiday in some municipalities of SN and TH"),
    reg(fmt(year, 8, 15), "Assumption Day", "Mariä Himmelfahrt", ["SL"], "In BY only in municipalities with a predominantly Catholic population"),
    reg(fmt(year, 9, 20), "World Children's Day", "Weltkindertag", ["TH"]),
    reg(fmt(year, 10, 31), "Reformation Day", "Reformationstag", ["BB", "MV", "SN", "ST", "TH", "HB", "HH", "NI", "SH"]),
    reg(fmt(year, 11, 1), "All Saints' Day", "Allerheiligen", ["BW", "BY", "NW", "RP", "SL"]),
    reg(bussUndBettag(year), "Repentance and Prayer Day", "Buß- und Bettag", ["SN"]),
  ];
}

function hungary(year: number): H[] {
  const e = easterSunday(year);
  return [
    nat(fmt(year, 1, 1), "New Year's Day", "Újév"),
    nat(fmt(year, 3, 15), "National Day", "Nemzeti ünnep"),
    nat(addDays(e, -2), "Good Friday", "Nagypéntek"),
    nat(addDays(e, 1), "Easter Monday", "Húsvéthétfő"),
    nat(fmt(year, 5, 1), "Labour Day", "A munka ünnepe"),
    nat(addDays(e, 50), "Whit Monday", "Pünkösdhétfő"),
    nat(fmt(year, 8, 20), "St. Stephen's Day", "Az államalapítás ünnepe"),
    nat(fmt(year, 10, 23), "Republic Day", "Nemzeti ünnep (1956)"),
    nat(fmt(year, 11, 1), "All Saints' Day", "Mindenszentek"),
    nat(fmt(year, 12, 25), "Christmas Day", "Karácsony"),
    nat(fmt(year, 12, 26), "Second Day of Christmas", "Karácsony másnapja"),
  ];
}

function france(year: number): H[] {
  const e = easterSunday(year);
  return [
    nat(fmt(year, 1, 1), "New Year's Day", "Jour de l'an"),
    nat(addDays(e, 1), "Easter Monday", "Lundi de Pâques"),
    nat(fmt(year, 5, 1), "Labour Day", "Fête du Travail"),
    nat(fmt(year, 5, 8), "Victory in Europe Day", "Victoire 1945"),
    nat(addDays(e, 39), "Ascension Day", "Ascension"),
    nat(addDays(e, 50), "Whit Monday", "Lundi de Pentecôte"),
    nat(fmt(year, 7, 14), "Bastille Day", "Fête nationale"),
    nat(fmt(year, 8, 15), "Assumption Day", "Assomption"),
    nat(fmt(year, 11, 1), "All Saints' Day", "Toussaint"),
    nat(fmt(year, 11, 11), "Armistice Day", "Armistice 1918"),
    nat(fmt(year, 12, 25), "Christmas Day", "Noël"),
    reg(addDays(e, -2), "Good Friday", "Vendredi saint", ["57", "67", "68"]),
    reg(fmt(year, 12, 26), "St. Stephen's Day", "Saint-Étienne", ["57", "67", "68"]),
  ];
}

function italy(year: number): H[] {
  const e = easterSunday(year);
  return [
    nat(fmt(year, 1, 1), "New Year's Day", "Capodanno"),
    nat(fmt(year, 1, 6), "Epiphany", "Epifania"),
    nat(addDays(e, 1), "Easter Monday", "Lunedì dell'Angelo"),
    nat(fmt(year, 4, 25), "Liberation Day", "Festa della Liberazione"),
    nat(fmt(year, 5, 1), "Labour Day", "Festa dei Lavoratori"),
    nat(fmt(year, 6, 2), "Republic Day", "Festa della Repubblica"),
    nat(fmt(year, 8, 15), "Assumption Day", "Ferragosto"),
    nat(fmt(year, 11, 1), "All Saints' Day", "Ognissanti"),
    nat(fmt(year, 12, 8), "Immaculate Conception", "Immacolata Concezione"),
    nat(fmt(year, 12, 25), "Christmas Day", "Natale"),
    nat(fmt(year, 12, 26), "St. Stephen's Day", "Santo Stefano"),
  ];
}

function netherlands(year: number): H[] {
  const e = easterSunday(year);
  const kings = fmt(year, 4, 27);
  return [
    nat(fmt(year, 1, 1), "New Year's Day", "Nieuwjaarsdag"),
    nat(addDays(e, -2), "Good Friday", "Goede Vrijdag", "Not a statutory day off for everyone"),
    nat(e, "Easter Sunday", "Eerste Paasdag"),
    nat(addDays(e, 1), "Easter Monday", "Tweede Paasdag"),
    nat(weekday(kings) === 0 ? fmt(year, 4, 26) : kings, "King's Day", "Koningsdag"),
    nat(fmt(year, 5, 5), "Liberation Day", "Bevrijdingsdag", "National holiday; day off only in some sectors / every 5 years"),
    nat(addDays(e, 39), "Ascension Day", "Hemelvaartsdag"),
    nat(addDays(e, 49), "Whit Sunday", "Eerste Pinksterdag"),
    nat(addDays(e, 50), "Whit Monday", "Tweede Pinksterdag"),
    nat(fmt(year, 12, 25), "Christmas Day", "Eerste Kerstdag"),
    nat(fmt(year, 12, 26), "Boxing Day", "Tweede Kerstdag"),
  ];
}

function spain(year: number): H[] {
  const e = easterSunday(year);
  return [
    nat(fmt(year, 1, 1), "New Year's Day", "Año Nuevo"),
    nat(fmt(year, 1, 6), "Epiphany", "Reyes"),
    nat(addDays(e, -2), "Good Friday", "Viernes Santo"),
    nat(fmt(year, 5, 1), "Labour Day", "Fiesta del Trabajo"),
    nat(fmt(year, 8, 15), "Assumption Day", "Asunción de la Virgen"),
    nat(fmt(year, 10, 12), "National Day", "Fiesta Nacional de España"),
    nat(fmt(year, 11, 1), "All Saints' Day", "Todos los Santos"),
    nat(fmt(year, 12, 6), "Constitution Day", "Día de la Constitución"),
    nat(fmt(year, 12, 8), "Immaculate Conception", "Inmaculada Concepción"),
    nat(fmt(year, 12, 25), "Christmas Day", "Navidad"),
  ];
}

function poland(year: number): H[] {
  const e = easterSunday(year);
  return [
    nat(fmt(year, 1, 1), "New Year's Day", "Nowy Rok"),
    nat(fmt(year, 1, 6), "Epiphany", "Święto Trzech Króli"),
    nat(e, "Easter Sunday", "Niedziela Wielkanocna"),
    nat(addDays(e, 1), "Easter Monday", "Poniedziałek Wielkanocny"),
    nat(fmt(year, 5, 1), "Labour Day", "Święto Pracy"),
    nat(fmt(year, 5, 3), "Constitution Day", "Święto Konstytucji 3 Maja"),
    nat(addDays(e, 49), "Whit Sunday", "Zielone Świątki"),
    nat(addDays(e, 60), "Corpus Christi", "Boże Ciało"),
    nat(fmt(year, 8, 15), "Assumption Day", "Wniebowzięcie NMP"),
    nat(fmt(year, 11, 1), "All Saints' Day", "Wszystkich Świętych"),
    nat(fmt(year, 11, 11), "Independence Day", "Narodowe Święto Niepodległości"),
    nat(fmt(year, 12, 25), "Christmas Day", "Boże Narodzenie"),
    nat(fmt(year, 12, 26), "Second Day of Christmas", "Drugi dzień Bożego Narodzenia"),
  ];
}

function czechia(year: number): H[] {
  const e = easterSunday(year);
  return [
    nat(fmt(year, 1, 1), "New Year's Day / Restoration Day", "Den obnovy samostatného českého státu"),
    nat(addDays(e, -2), "Good Friday", "Velký pátek"),
    nat(addDays(e, 1), "Easter Monday", "Velikonoční pondělí"),
    nat(fmt(year, 5, 1), "Labour Day", "Svátek práce"),
    nat(fmt(year, 5, 8), "Liberation Day", "Den vítězství"),
    nat(fmt(year, 7, 5), "Saints Cyril and Methodius Day", "Den slovanských věrozvěstů Cyrila a Metoděje"),
    nat(fmt(year, 7, 6), "Jan Hus Day", "Den upálení mistra Jana Husa"),
    nat(fmt(year, 9, 28), "Czech Statehood Day", "Den české státnosti"),
    nat(fmt(year, 10, 28), "Independent Czechoslovak State Day", "Den vzniku samostatného československého státu"),
    nat(fmt(year, 11, 17), "Struggle for Freedom and Democracy Day", "Den boje za svobodu a demokracii"),
    nat(fmt(year, 12, 24), "Christmas Eve", "Štědrý den"),
    nat(fmt(year, 12, 25), "Christmas Day", "1. svátek vánoční"),
    nat(fmt(year, 12, 26), "St. Stephen's Day", "2. svátek vánoční"),
  ];
}

function slovakia(year: number): H[] {
  const e = easterSunday(year);
  return [
    nat(fmt(year, 1, 1), "Day of the Establishment of the Slovak Republic", "Deň vzniku Slovenskej republiky"),
    nat(fmt(year, 1, 6), "Epiphany", "Zjavenie Pána"),
    nat(addDays(e, -2), "Good Friday", "Veľký piatok"),
    nat(addDays(e, 1), "Easter Monday", "Veľkonočný pondelok"),
    nat(fmt(year, 5, 1), "Labour Day", "Sviatok práce"),
    nat(fmt(year, 5, 8), "Victory over Fascism Day", "Deň víťazstva nad fašizmom"),
    nat(fmt(year, 7, 5), "Saints Cyril and Methodius Day", "Sviatok svätého Cyrila a svätého Metoda"),
    nat(fmt(year, 8, 29), "Slovak National Uprising Anniversary", "Výročie SNP"),
    nat(fmt(year, 9, 1), "Day of the Constitution", "Deň Ústavy Slovenskej republiky"),
    nat(fmt(year, 9, 15), "Day of Our Lady of Sorrows", "Sedembolestná Panna Mária"),
    nat(fmt(year, 11, 1), "All Saints' Day", "Sviatok Všetkých svätých"),
    nat(fmt(year, 11, 17), "Struggle for Freedom and Democracy Day", "Deň boja za slobodu a demokraciu"),
    nat(fmt(year, 12, 24), "Christmas Eve", "Štedrý deň"),
    nat(fmt(year, 12, 25), "Christmas Day", "Prvý sviatok vianočný"),
    nat(fmt(year, 12, 26), "St. Stephen's Day", "Druhý sviatok vianočný"),
  ];
}

const GENERATORS: Record<string, (y: number) => H[]> = {
  AT: austria, DE: germany, HU: hungary, FR: france, IT: italy, NL: netherlands,
  ES: spain, PL: poland, CZ: czechia, SK: slovakia,
};

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const byDate = (a: H, b: H) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

export interface HolidayEntry extends Holiday {
  weekday: string;
}

/**
 * List public holidays for a country/year.
 * - With region: national holidays + holidays of that region.
 * - Without region (AT/DE/FR): national holidays only; regionalHolidays lists the regional ones separately.
 */
export function listHolidays(country: string, year: number, region?: string | null): {
  country: string; year: number; region: string | null; holidays: HolidayEntry[]; regionalHolidays?: HolidayEntry[];
} {
  const c = normalizeCountry(country);
  const r = normalizeRegion(c, region);
  if (!Number.isInteger(year) || year < 1583 || year > 4099) {
    throw new ApiError(400, "invalid_year", "year must be an integer between 1583 and 4099 (Gregorian calendar)");
  }
  const all = GENERATORS[c]!(year).sort(byDate);
  const withWd = (h: H): HolidayEntry => ({ ...h, weekday: WD[weekday(h.date)]! });
  const national = all.filter((h) => h.scope === "national");
  const regional = all.filter((h) => h.scope !== "national");
  if (r) {
    const holidays = [...national, ...regional.filter((h) => (h.scope as string[]).includes(r))].sort(byDate).map(withWd);
    return { country: c, year, region: r, holidays };
  }
  return {
    country: c, year, region: null,
    holidays: national.map(withWd),
    ...(regional.length ? { regionalHolidays: regional.map(withWd) } : {}),
  };
}

const holidayCache = new Map<string, Map<ISODate, Holiday[]>>();

/** Holidays applicable on a date for country (+region). Without region only national holidays count. */
export function holidaysOn(date: ISODate, country: string, region?: string | null): { country: string; region?: string; holidays: Holiday[] } {
  const c = normalizeCountry(country);
  const r = normalizeRegion(c, region);
  const { y } = parseISO(date);
  const key = c + "-" + y;
  let map = holidayCache.get(key);
  if (!map) {
    map = new Map();
    for (const h of GENERATORS[c]!(y)) {
      const arr = map.get(h.date) ?? [];
      arr.push(h);
      map.set(h.date, arr);
    }
    holidayCache.set(key, map);
  }
  const hs = (map.get(date) ?? []).filter((h) => h.scope === "national" || (r !== undefined && (h.scope as string[]).includes(r)));
  return { country: c, region: r, holidays: hs };
}
