// node scripts/lib/http.ladder.test.mjs : the retry ladder against a local server that misbehaves on demand
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Cache and ledger go to a throwaway dir so this test never touches the real stale copies or health file.
process.env.JOBOPS_CACHE_DIR = mkdtempSync(join(tmpdir(), "jobops-http-"));
process.env.JOBOPS_RUNLOG = join(process.env.JOBOPS_CACHE_DIR, "run-log.jsonl");
const { tlsFetch, closeHttp, _setPolicy, flushHttpHealth } = await import("./http.mjs");
const { readRuns } = await import("./run-log.mjs");

const hits = {};
const srv = createServer((req, res) => {
  const p = req.url.split("?")[0];
  hits[p] = (hits[p] ?? 0) + 1;
  const ua = req.headers["user-agent"] || "";
  const send = (c, body, h = {}) => { res.writeHead(c, { "content-type": "text/html", ...h }); res.end(body); };
  switch (p) {
    case "/ok": return send(200, JSON.stringify({ hits: [1, 2, 3] }), { "content-type": "application/json" });
    case "/flaky": return hits[p] < 3 ? send(500, "boom") : send(200, "recovered");
    case "/tls": return /Chrome\//.test(ua) ? send(403, "forbidden") : send(200, "safari-or-firefox-ok");
    case "/limited": return send(429, "slow down", { "retry-after": "1" });
    case "/limited-once": return hits[p] === 1 ? send(429, "slow down", { "retry-after": "1" }) : send(200, "after-wait");
    case "/challenge": return send(200, "<html><head><title>Just a moment...</title></head><body>cf-chl-bypass</body></html>");
    case "/down": return send(503, "maintenance");
    case "/dead": return send(404, "<html><title>Not found</title></html>");
    case "/hdr": return send(200, JSON.stringify({ ua, sf: req.headers["sec-fetch-mode"], ref: req.headers["referer"], accept: req.headers["accept"] }), { "content-type": "application/json" });
    default: return send(404, "nope");
  }
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
_setPolicy({ defaults: { minGapMs: 10, retries: 3 } });

let fail = 0;
const check = (name, cond, extra = "") => { console.log(cond ? "PASS" : "FAIL", name, extra); if (!cond) fail++; };

let r = await tlsFetch(`${base}/ok`);
check("200 ok", r.outcome === "ok" && r.attempts === 1 && !r.stale && (await r.json()).hits.length === 3, `attempts=${r.attempts}`);

r = await tlsFetch(`${base}/flaky`);
check("500 twice then 200 recovers", r.outcome === "ok" && r.attempts === 3 && (await r.text()) === "recovered", `attempts=${r.attempts}`);

r = await tlsFetch(`${base}/tls`);
if (process.env.JOBOPS_TLS === "off") console.log("SKIP 403 profile switch (no worker: Node's UA is not Chrome, so the server never 403s)");
else check("403 on chrome, ok on the next profile", r.outcome === "ok" && r.attempts === 2, `attempts=${r.attempts} status=${r.status}`);

r = await tlsFetch(`${base}/limited-once`);
check("429 with Retry-After waits then succeeds", r.outcome === "ok" && r.attempts === 2, `attempts=${r.attempts}`);

r = await tlsFetch(`${base}/limited`);
const before = hits["/limited"];
const r2 = await tlsFetch(`${base}/limited`);
check("persistent 429 cools the host, later calls do not hit it", r.outcome === "blocked" && hits["/limited"] === before && r2.status === 429, `hits=${hits["/limited"]}`);

_setPolicy({ defaults: { minGapMs: 10, retries: 3 } }); // clears the cooldown

r = await tlsFetch(`${base}/challenge`);
check("challenge page stops, no retry", r.outcome === "blocked" && r.attempts === 1 && hits["/challenge"] === 1, `attempts=${r.attempts}`);

// stale: prime the cache with a good copy, then make the same URL fail
await tlsFetch(`${base}/stalecase`); // 404 first: must NOT be cached
let g = await tlsFetch(`${base}/down`);
check("503 with no cached copy returns the failure, not stale", g.status === 503 && !g.stale, `stale=${g.stale}`);

r = await tlsFetch(`${base}/ok`); // fresh again so /ok is cached
// flip /ok into a failure by pointing the same key at a failing server path is not possible, so use a second server state:
srv.removeAllListeners("request");
srv.on("request", (req, res) => { res.writeHead(503); res.end("down"); });
r = await tlsFetch(`${base}/ok`);
check("failing source serves the last good copy, flagged stale", r.stale === true && r.ok && (await r.json()).hits.length === 3 && r.staleAt, `stale=${r.stale} at=${r.staleAt}`);
r = await tlsFetch(`${base}/ok`, { noStale: true });
check("noStale (liveness probes) never serves a cached copy", !r.stale && r.status === 503, `status=${r.status}`);

flushHttpHealth();
const logged = readRuns().filter((x) => x.kind === "http" && x.name.startsWith("127.0.0.1"));
check("run log gets a dated line per host with status and code", logged.length === 1 && /^\d{4}-\d\d-\d\d$/.test(logged[0].date) && logged[0].status && logged[0].code, JSON.stringify(logged[0]));

console.log(fail ? `\n${fail} FAILED` : "\nOK");
closeHttp(); srv.close();
process.exit(fail ? 1 : 0);
