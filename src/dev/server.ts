import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { handleApp } from "../core/app.js";
import { getDeps } from "../core/runtime.js";
import { issueApiKey, InMemoryKeyStore } from "../auth/store.js";

/** Local dev server (no Netlify CLI needed): npm run dev */
const port = Number(process.env.PORT ?? 8787);

async function main() {
  const deps = await getDeps();
  if (!process.env.EUAI_DEV_API_KEYS && deps.store instanceof InMemoryKeyStore) {
    for (const plan of ["free", "starter", "pro", "business"] as const) {
      await issueApiKey(deps.store, { plan, plaintext: "euai_test_" + plan, mode: "test" });
    }
    console.log("Seeded local dev keys: euai_test_free, euai_test_starter, euai_test_pro, euai_test_business");
  }

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const url = "http://" + (req.headers.host ?? "localhost:" + port) + (req.url ?? "/");
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
      else if (v !== undefined) headers.set(k, v);
    }
    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
    });
    const pathname = new URL(url).pathname.replace(/\/+$/, "") || "/";
    const publicRoot = fileURLToPath(new URL("../../public/", import.meta.url));
    const staticMap: Record<string, string> = {
      "/": "index.html", "/index.html": "index.html",
      "/impressum": "impressum.html", "/impressum.html": "impressum.html",
      "/privacy": "privacy.html", "/privacy.html": "privacy.html",
      "/terms": "terms.html", "/terms.html": "terms.html",
      "/avv": "avv.html", "/avv.html": "avv.html", "/dpa": "avv.html", "/dpa.html": "avv.html",
      "/styles.css": "styles.css", "/app.js": "app.js", "/i18n.js": "i18n.js", "/beacon.js": "beacon.js",
      "/llms.txt": "llms.txt", "/og.png": "og.png",
    };
    const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".png": "image/png" };
    if ((req.method === "GET" || req.method === "HEAD") && staticMap[pathname]) {
      const file = publicRoot + staticMap[pathname];
      const ext = file.slice(file.lastIndexOf("."));
      res.statusCode = 200;
      res.setHeader("content-type", types[ext] ?? "application/octet-stream");
      res.end(req.method === "HEAD" ? undefined : await readFile(file));
      return;
    }
    const response = await handleApp(request, deps);
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  server.listen(port, () => console.log("EuroMCP local server on http://localhost:" + port + "  (REST /api/v1, MCP /mcp)"));
}

main().catch((e) => { console.error(e); process.exit(1); });
