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
    // Static legal pages (on Netlify these are served from public/ via redirects).
    const pathname = new URL(url).pathname.replace(/\/$/, "");
    const legal = pathname.replace(/\.html$/, "");
    if (["/impressum", "/privacy", "/terms", "/avv", "/dpa"].includes(legal) && (req.method === "GET" || req.method === "HEAD")) {
      const file = fileURLToPath(new URL("../../public" + (legal === "/dpa" ? "/avv" : legal) + ".html", import.meta.url));
      res.statusCode = 200;
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(await readFile(file));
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
