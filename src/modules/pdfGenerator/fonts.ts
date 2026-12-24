import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fonts (DejaVu, free license, full Latin + Hungarian ő/ű + German äöüß coverage)
 * are bundled into the repo under assets/fonts and declared in netlify.toml
 * [functions].included_files so they exist at runtime on Netlify.
 */
export type FontKey = "sans" | "sansBold" | "serif" | "serifBold";

const FILES: Record<FontKey, string> = {
  sans: "DejaVuSans.ttf",
  sansBold: "DejaVuSans-Bold.ttf",
  serif: "DejaVuSerif.ttf",
  serifBold: "DejaVuSerif-Bold.ttf",
};

const cache = new Map<FontKey, Uint8Array>();

function candidateDirs(): string[] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return [
    process.env.EUAI_FONT_DIR,
    path.resolve(process.cwd(), "assets/fonts"),
    path.resolve(here, "../../../assets/fonts"),
    path.resolve(here, "../../assets/fonts"),
    path.resolve(here, "assets/fonts"),
    "/usr/share/fonts/truetype/dejavu",
    "/var/task/assets/fonts",
  ].filter((d): d is string => !!d);
}

export async function loadFont(key: FontKey): Promise<Uint8Array> {
  const hit = cache.get(key);
  if (hit) return hit;
  for (const dir of candidateDirs()) {
    const p = path.join(dir, FILES[key]);
    if (existsSync(p)) {
      const buf = new Uint8Array(await readFile(p));
      cache.set(key, buf);
      return buf;
    }
  }
  throw new Error("Font " + FILES[key] + " not found. Searched: " + candidateDirs().join(", "));
}
