import { inflateSync } from "node:zlib";

/**
 * Best-effort text extraction from ordinary (non-scanned) PDFs.
 * Reads content streams, inflates FlateDecode where possible, and collects
 * Tj / TJ / ' / " text operators. This is not a full PDF renderer and does
 * not OCR image-only pages.
 */
export function extractPdfText(bytes: Uint8Array): { text: string; pageHint: number; warnings: string[] } {
  const warnings: string[] = [];
  const latin1 = Buffer.from(bytes).toString("latin1");
  if (!latin1.startsWith("%PDF")) {
    return { text: "", pageHint: 0, warnings: ["Not a PDF file"] };
  }
  const pageHint = (latin1.match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  const chunks: string[] = [];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  let streams = 0;
  while ((m = re.exec(latin1))) {
    streams++;
    const raw = Buffer.from(m[1]!, "latin1");
    let decoded: Buffer = raw;
    try { decoded = inflateSync(raw); } catch { /* uncompressed or other filter */ }
    const content = decoded.toString("latin1");
    if (!/\bTj\b|\bTJ\b|'|"/.test(content) && !/\(.*\)/.test(content)) continue;
    chunks.push(extractOperators(content));
  }
  const text = chunks.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) {
    warnings.push("No extractable text operators were found. The PDF may be scanned, image-only, or use an unsupported encoding. OCR is not available.");
  } else if (streams > 0 && text.length < 40) {
    warnings.push("Very little text was extracted; layout or encoding may be incomplete.");
  }
  return { text, pageHint, warnings };
}

function extractOperators(content: string): string {
  const out: string[] = [];
  // (literal) Tj
  const tj = /\((?:\\.|[^\\)])*\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = tj.exec(content))) out.push(unescapePdf(m[0].replace(/\s*Tj$/, "").slice(1, -1)));
  // [(a) 10 (b)] TJ
  const TJ = /\[(.*?)\]\s*TJ/gs;
  while ((m = TJ.exec(content))) {
    const parts: string[] = [];
    const inner = m[1]!;
    const lit = /\((?:\\.|[^\\)])*\)/g;
    let p: RegExpExecArray | null;
    while ((p = lit.exec(inner))) parts.push(unescapePdf(p[0].slice(1, -1)));
    if (parts.length) out.push(parts.join(""));
  }
  // hex strings <...> Tj
  const hex = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  while ((m = hex.exec(content))) {
    const hexStr = m[1]!.replace(/\s/g, "");
    if (hexStr.length % 2 === 0) {
      try { out.push(Buffer.from(hexStr, "hex").toString("latin1")); } catch { /* ignore */ }
    }
  }
  return out.join(" ");
}

function unescapePdf(s: string): string {
  return s
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\b/g, "\b")
    .replace(/\\f/g, "\f")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\")
    .replace(/\\(\d{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}
