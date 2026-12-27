import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import type { Locale } from "../core/locales.js";

function candidatePublicDirs(): string[] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return [
    process.env.EUAI_PUBLIC_DIR,
    path.resolve(process.cwd(), "public"),
    path.resolve(here, "../../../public"),
    path.resolve(here, "../../public"),
    path.resolve(here, "public"),
    "/var/task/public",
    "/var/task",
  ].filter((d): d is string => !!d);
}

export function readPublicFile(name: string): string {
  const searched: string[] = [];
  for (const dir of candidatePublicDirs()) {
    const p = path.join(dir, name);
    searched.push(p);
    if (existsSync(p)) return readFileSync(p, "utf8");
  }
  throw new Error("Public file " + name + " not found. Searched: " + searched.join(", "));
}

let cachedI18n: Record<string, Record<string, string>> | undefined;

export function loadPortalI18n(): Record<string, Record<string, string>> {
  if (cachedI18n) return cachedI18n;
  const src = readPublicFile("i18n.js");
  const ctx: { window: { I18N?: Record<string, Record<string, string>> } } = { window: {} };
  vm.runInNewContext(src, ctx);
  if (!ctx.window.I18N || !ctx.window.I18N.en) throw new Error("public/i18n.js did not define window.I18N");
  cachedI18n = ctx.window.I18N;
  return cachedI18n;
}

export function portalStrings(locale: Locale): Record<string, string> {
  const all = loadPortalI18n();
  return { ...all.en, ...(all[locale] ?? {}) };
}
