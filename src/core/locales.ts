/**
 * Single source of truth: the 24 official languages of the European Union.
 * Sorted alphabetically by ISO 639-1 code.
 */
export const SUPPORTED_LOCALES = [
  "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hr",
  "hu", "it", "lt", "lv", "mt", "nl", "pl", "pt", "ro", "sk", "sl", "sv",
] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

/** Backwards-compatible alias. */
export const LOCALES = SUPPORTED_LOCALES;

export function isLocale(x: unknown): x is Locale {
  return typeof x === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(x);
}

/** Native language names (for language switchers and docs). */
export const LOCALE_NATIVE_NAMES: Record<Locale, string> = {
  bg: "Български", cs: "Čeština", da: "Dansk", de: "Deutsch", el: "Ελληνικά", en: "English",
  es: "Español", et: "Eesti", fi: "Suomi", fr: "Français", ga: "Gaeilge", hr: "Hrvatski",
  hu: "Magyar", it: "Italiano", lt: "Lietuvių", lv: "Latviešu", mt: "Malti", nl: "Nederlands",
  pl: "Polski", pt: "Português", ro: "Română", sk: "Slovenčina", sl: "Slovenščina", sv: "Svenska",
};

/** Intl locale used for number/currency/date formatting. */
export const INTL_LOCALE: Record<Locale, string> = {
  bg: "bg-BG", cs: "cs-CZ", da: "da-DK", de: "de-DE", el: "el-GR", en: "en-IE",
  es: "es-ES", et: "et-EE", fi: "fi-FI", fr: "fr-FR", ga: "ga-IE", hr: "hr-HR",
  hu: "hu-HU", it: "it-IT", lt: "lt-LT", lv: "lv-LV", mt: "mt-MT", nl: "nl-NL",
  pl: "pl-PL", pt: "pt-PT", ro: "ro-RO", sk: "sk-SK", sl: "sl-SI", sv: "sv-SE",
};
