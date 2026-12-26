import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";

const PAGES = ["impressum", "privacy", "terms", "avv"];

describe("legal pages", () => {
  for (const p of PAGES) {
    it(p + ".html has DE/EN/HU sections, verified company facts and no TODO markers", () => {
      const html = readFileSync("public/" + p + ".html", "utf8");
      for (const l of ["de", "en", "hu"]) expect(html).toContain('<section data-lang="' + l + '"');
      expect(html).toContain("REM Rein e.U.");
      expect(html).toMatch(/support@euromcp\.com|privacy@euromcp\.com/);
      expect(html).not.toContain("katyenka25@gmail.com");
      expect(html).not.toContain("[TODO");
      expect(html).toContain("Langenharterstraße 21, Tür 17, 4300 St. Valentin");
      expect(html).toContain("EuroMCP");
      expect(html).not.toContain("EU AI Eszköztár");
      expect(html).not.toContain("Bendikstra");
      expect(html).toContain('rel="canonical" href="https://euromcp.com/' + (p === "avv" ? "dpa" : p) + '"');
      for (const q of PAGES) expect(html).toContain('href="/' + q + '"');
    });
  }
  it("terms state no legal advice and Factur-X compatibility", () => {
    const html = readFileSync("public/terms.html", "utf8");
    expect(html).toContain("do not constitute legal advice");
    expect(html).toContain("Factur-X");
  });
  it("footer of index.html links the legal pages", () => {
    const html = readFileSync("public/index.html", "utf8");
    const footer = html.slice(html.indexOf("<footer"));
    for (const q of PAGES) expect(footer).toContain('href="/' + q + '"');
    expect(html).toContain("EuroMCP");
  });
  it("netlify.toml routes clean legal URLs", () => {
    const toml = readFileSync("netlify.toml", "utf8");
    for (const q of PAGES) expect(toml).toMatch(new RegExp('from = "/' + q + '"\\s+to = "/' + q + '\\.html"'));
  });
  it("local dev server serves /impressum, /privacy, /terms", async () => {
    const port = 8799;
    const child: ChildProcess = spawn("npx", ["tsx", "src/dev/server.ts"], { env: { ...process.env, PORT: String(port), EUAI_STORE: "memory" }, stdio: "ignore" });
    try {
      let ok = false;
      for (let i = 0; i < 60 && !ok; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try { ok = (await fetch("http://localhost:" + port + "/api/v1/health")).ok; } catch { /* retry */ }
      }
      expect(ok).toBe(true);
      const health = await (await fetch("http://localhost:" + port + "/api/v1/health")).json();
      expect(health.storage).toBe("memory");
      for (const q of [...PAGES, "dpa"]) {
        for (const suffix of ["", ".html", "/"]) {
          const r = await fetch("http://localhost:" + port + "/" + q + suffix);
          expect(r.status, q + suffix).toBe(200);
          expect(r.headers.get("content-type")).toContain("text/html");
          expect(await r.text()).toContain("REM Rein e.U.");
        }
      }
    } finally {
      child.kill();
    }
  }, 60_000);
});

describe("domains", () => {
  it("netlify.toml redirects aliases to https://euromcp.com with 301", () => {
    const toml = readFileSync("netlify.toml", "utf8");
    for (const h of ["www.euromcp.com", "euromcp.dev", "www.euromcp.dev", "euromcp.eu", "www.euromcp.eu"]) {
      expect(toml).toContain('from = "https://' + h + '/*"');
    }
    expect(toml.match(/to = "https:\/\/euromcp\.com\/:splat"/g)?.length).toBe(10); // https + http rules
    expect(toml).not.toContain("eu-ai-toolkit-mvp.netlify.app/*");
    const edge = readFileSync("netlify/edge-functions/canonical-domain.ts", "utf8");
    for (const h of ["www.euromcp.com", "euromcp.dev", "www.euromcp.dev", "euromcp.eu", "www.euromcp.eu"]) expect(edge).toContain('"' + h + '"');
    expect(edge).toContain("status: 301");
  });
  it("impressum shows all verified register details in DE/EN/HU", () => {
    const html = readFileSync("public/impressum.html", "utf8");
    for (const v of ["FN 511566d", "Landesgericht St. Pölten", "ATU69317946", "40326573", "Bezirkshauptmannschaft Amstetten", "UBIT", "+43 681 2072 17 71"]) {
      expect(html.split(v).length - 1, v).toBeGreaterThanOrEqual(3);
    }
  });
  it("canonical URLs in docs and distribution point to euromcp.com", () => {
    expect(readFileSync("public/index.html", "utf8")).toContain('rel="canonical" href="https://euromcp.com/"');
    expect(readFileSync("public/llms.txt", "utf8")).toContain("https://euromcp.com");
    const sj = JSON.parse(readFileSync("distribution/mcp-registry/server.json", "utf8"));
    expect(sj.name).toBe("com.euromcp/euromcp");
    expect(sj.remotes[0].url).toBe("https://euromcp.com/mcp");
    for (const f of ["distribution/glama/glama.json", "distribution/smithery/smithery.yaml", "distribution/rapidapi/README.md", "distribution/apify/README.md"]) {
      expect(readFileSync(f, "utf8"), f).not.toContain("https://eu-ai-toolkit-mvp.netlify.app");
    }
  });
});

describe("branding and distribution kit", () => {
  it("portal, llms.txt, OpenAPI title use EuroMCP", async () => {
    for (const f of ["public/index.html", "public/i18n.js", "public/llms.txt"]) expect(readFileSync(f, "utf8")).toContain("EuroMCP");
    const { buildOpenApi } = await import("../src/core/openapi.js");
    expect(JSON.stringify(buildOpenApi("https://example.com"))).toContain("EuroMCP API");
  });
  it("distribution manifests are valid and branded EuroMCP", () => {
    for (const f of ["distribution/mcp-registry/server.json", "distribution/glama/glama.json", "distribution/apify/actor.json"]) {
      const txt = readFileSync(f, "utf8");
      const j = JSON.parse(txt);
      expect(JSON.stringify(j)).toContain("EuroMCP");
    }
    for (const f of ["distribution/smithery/smithery.yaml", "distribution/rapidapi/README.md", "distribution/apify/README.md"]) {
      expect(readFileSync(f, "utf8")).toContain("EuroMCP");
    }
  });
});

describe("legal v2.1 content", () => {
  it("terms are version 2.1 with Data Act switching, EUR 500 minimum and prevailing German clause", () => {
    const html = readFileSync("public/terms.html", "utf8");
    for (const v of ["Version 2.1", "2023/2854", "EUR 500", "mindestens jedoch auf EUR 500", "9.4", "10.4", "18.2"]) expect(html, v).toContain(v);
    expect(html).toContain("https://euromcp.com/dpa");
  });
  it("privacy 2.1 highlights the Art. 21 right to object in DE/EN/HU", () => {
    const html = readFileSync("public/privacy.html", "utf8");
    expect(html).toContain("Version 2.1");
    expect(html.split('class="objection"').length - 1).toBe(3);
    for (const v of ["Widerspruchsrecht (Art. 21 DSGVO)", "Right to object (Art. 21 GDPR)", "Tiltakozási jog (GDPR 21. cikk)"]) expect(html).toContain(v);
  });
  it("AVV 1.1 is published with sub-processor table", () => {
    const html = readFileSync("public/avv.html", "utf8");
    expect(html).toContain("Version 1.1");
    expect(html).toContain("Neon, Inc.");
    expect(html.split("<table>").length - 1).toBe(3);
  });
  it("signup and checkout forms require legal acceptance and B2B details", () => {
    const html = readFileSync("public/index.html", "utf8");
    expect(html).toContain('id="keyTerms" type="checkbox" required');
    expect(html).toContain('id="paidTerms" type="checkbox" required');
    expect(html).toContain('id="paidCompany"');
    expect(html).toContain('id="paidVat"');
    expect(html).not.toMatch(/id="(keyTerms|paidTerms)"[^>]*checked/);
    const js = readFileSync("public/app.js", "utf8");
    expect(js).toContain("acceptedTerms");
    expect(js).toContain("companyName");
    expect(js).toContain("vatId");
  });
});
