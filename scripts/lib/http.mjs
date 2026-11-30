/**
 * One HTTP client for every scraper: a Chrome TLS / HTTP2 fingerprint via curl_cffi, a per-host
 * pacing gate, a retry ladder, a stale-on-error cache and a health ledger, all behind `tlsFetch`.
 *
 * `tlsFetch(url, init)` is a drop-in for `fetch` (headers, method, body, redirect, signal). The result
 * has `ok`, `status`, `url`, `headers.get()`, `text()`, `json()` and four extras:
 *   outcome   "ok" | "empty" | "blocked" | "error"      how the LAST attempt classified
 *   stale     true when the body is the last good copy served after live attempts failed
 *   staleAt   ISO time of that copy
 *   attempts  how many live requests it took
 *
 * The ladder (policy in profile/http-policy.json, defaults below):
 *   1. wait for the host's turn (one at a time per host, min gap + jitter)
 *   2. send with browser-coherent headers (navigate or xhr profile; our User-Agent is dropped, the
 *      impersonated browser sets its own, because a Chrome handshake with a "JobOps" UA is a mismatch)
 *   3. classify: ok / empty (2xx, no body) / blocked (403, 429, or a 200 challenge page) / error (5xx, transport)
 *   4. error or empty  -> backoff 1s, 2s, 4s with jitter
 *      429             -> honour Retry-After once, then the host is cooled for the rest of the run
 *      403             -> retry once on another impersonation profile (chrome -> safari -> firefox)
 *      challenge page  -> STOP. Nothing here solves a captcha, sends a credential or retries a wall
 *   5. still failing   -> the policy's alternate URL(s), if any
 *   6. still failing   -> the last good copy (inbox-side .cache/http), flagged stale, unless JOBOPS_STALE=off
 *   7. every outcome is written to .cache/source-health.json (see scripts/source-health.mjs)
 *
 * Rules that stay on:
 *  - Public, unauthenticated endpoints only. No credentials, no cookies from his browser.
 *  - A surviving 403/429 or challenge page is a stop; callers keep their own handling of it.
 *
 * Env: JOBOPS_TLS=off     plain fetch instead of the worker (also the automatic fallback when python3
 *                         or curl_cffi is missing, with one warning). The ladder still runs.
 *      JOBOPS_TLS_PROFILE the first curl_cffi impersonation target (default "chrome")
 *      JOBOPS_STALE=off    never serve a stale copy; a failing source is reported down
 *      JOBOPS_HTTP_LADDER=off  single attempt, no pacing (debugging)
 */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const WORKER = join(dirname(fileURLToPath(import.meta.url)), "tls_worker.py");
const PROFILE = process.env.JOBOPS_TLS_PROFILE || "chrome";
const OFF = /^(0|off|false|no)$/i.test(process.env.JOBOPS_TLS || "");

let worker = null; // { proc, pending: Map, seq }
let broken = OFF; // true once the worker cannot start; everything then uses plain fetch
let warned = false;

function warnOnce(msg) {
  if (warned || OFF) return;
  warned = true;
  console.warn(`[http] ${msg}; using plain fetch (pip3 install -r scripts/requirements-tls.txt)`);
}

function start() {
  if (broken) return null;
  if (worker) return worker;
  const proc = spawn("python3", [WORKER], { stdio: ["pipe", "pipe", "ignore"] });
  const w = { proc, pending: new Map(), seq: 0 };
  proc.on("error", () => { broken = true; failAll(w, "worker did not start"); warnOnce("python3 not available"); });
  proc.on("exit", (code) => {
    if (worker === w) worker = null;
    if (code === 3) { broken = true; warnOnce("curl_cffi is not installed"); }
    failAll(w, `worker exited ${code}`);
  });
  proc.stdin.on("error", () => {});
  createInterface({ input: proc.stdout }).on("line", (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.fatal) return;
    const p = w.pending.get(m.id);
    if (p) { w.pending.delete(m.id); p.resolve(m); }
    if (!w.pending.size) hold(w, false);
  });
  worker = w;
  hold(w, false);
  return w;
}

/** The worker only keeps Node alive while a request is in flight, so a finished script still exits. */
function hold(w, on) {
  for (const h of [w.proc, w.proc.stdin, w.proc.stdout]) { try { on ? h.ref?.() : h.unref?.(); } catch {} }
}

function failAll(w, why) {
  for (const p of w.pending.values()) p.resolve({ error: why });
  w.pending.clear();
}

/** Stop the worker so a short script exits promptly. Safe to call more than once. */
export function closeHttp() {
  if (!worker) return;
  try { worker.proc.stdin.end(); } catch {}
  worker = null;
}
process.on("beforeExit", closeHttp);

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { appendRun } from "./run-log.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const POLICY_FILE = join(ROOT, "profile", "http-policy.json");
// JOBOPS_CACHE_DIR lets tests keep their copies and ledger out of the real ones.
const CACHE_BASE = process.env.JOBOPS_CACHE_DIR || join(ROOT, ".cache");
const CACHE_DIR = join(CACHE_BASE, "http");
const HEALTH_FILE = join(CACHE_BASE, "source-health.json");

const LADDER_OFF = /^(0|off|false|no)$/i.test(process.env.JOBOPS_HTTP_LADDER || "");
const STALE_OFF = /^(0|off|false|no)$/i.test(process.env.JOBOPS_STALE || "");
const FALLBACK_PROFILES = ["safari", "firefox"];
const MAX_STALE_BYTES = 12 * 1024 * 1024;

// ---------------------------------------------------------------- policy
const DEFAULTS = { minGapMs: 400, retries: 3, profile: "navigate", stale: true };
let _policy = null;
function policy() {
  if (_policy) return _policy;
  let file = {};
  try { file = existsSync(POLICY_FILE) ? JSON.parse(readFileSync(POLICY_FILE, "utf8")) : {}; } catch { file = {}; }
  _policy = { defaults: { ...DEFAULTS, ...(file.defaults || {}) }, hosts: file.hosts || {}, alt: file.alt || {} };
  return _policy;
}
const hostPolicy = (host) => ({ ...policy().defaults, ...(policy().hosts[host] || {}) });

// ---------------------------------------------------------------- headers
/** Headers a browser would send for this kind of request, added only where the caller set none. */
function browserHeaders(url, init, pol) {
  const u = new URL(url);
  const out = {};
  for (const [k, v] of Object.entries(init.headers ?? {})) if (k.toLowerCase() !== "user-agent") out[k] = v;
  const has = (k) => Object.keys(out).some((x) => x.toLowerCase() === k);
  const add = (k, v) => { if (!has(k)) out[k] = v; };
  const post = (init.method || "GET").toUpperCase() !== "GET";
  if (pol.profile === "xhr") {
    // A page on the same site calling its own API.
    add("accept", "application/json, text/plain, */*");
    add("referer", `${u.origin}/`);
    if (post) add("origin", u.origin);
    add("sec-fetch-dest", "empty"); add("sec-fetch-mode", "cors"); add("sec-fetch-site", "same-origin");
  } else {
    // A person opening the URL.
    add("accept", "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7");
    add("accept-language", "en-US,en;q=0.9");
    add("sec-fetch-dest", "document"); add("sec-fetch-mode", "navigate"); add("sec-fetch-site", "none"); add("sec-fetch-user", "?1");
    add("upgrade-insecure-requests", "1");
  }
  return out;
}

// ---------------------------------------------------------------- pacing
const nextFree = new Map(); // host -> epoch ms
const cooled = new Set();   // hosts that answered 429 this run
async function paced(host, minGapMs) {
  const now = Date.now();
  const at = Math.max(now, nextFree.get(host) ?? 0);
  nextFree.set(host, at + minGapMs + Math.random() * minGapMs * 0.5); // reserved synchronously: no two callers share a slot
  if (at > now) await sleep(at - now);
}
/** The same error `fetch` raises, so callers that test `e.name === "AbortError"` keep working. */
const abortError = () => Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
/** DNS failures are permanent for this run: retrying them only burns the caller's timeout. */
const DNS = /^(ENOTFOUND|EAI_AGAIN)$/;
const backoff = (attempt) => Math.min(30000, 1000 * 2 ** attempt) + Math.random() * 500;

// ---------------------------------------------------------------- classify
function classify(status, body, headers) {
  if (status === 429) return "blocked";
  if (status === 403 || status === 401) return "blocked";
  if (status >= 500 || status === 0) return "error";
  // 3xx only reaches here when the caller asked for redirect:"manual" (or after 30 hops): an answer.
  if (!String(body).trim()) return "empty";
  const ct = String(headers.get?.("content-type") ?? "");
  if (/html/i.test(ct) && isChallenge(body)) return "blocked";
  return "ok";
}

// ---------------------------------------------------------------- stale cache + health
const keyOf = (url, init) => createHash("sha1").update(`${(init.method || "GET").toUpperCase()} ${url} ${init.body ?? ""}`).digest("hex");
function cacheGet(k) {
  try { return JSON.parse(readFileSync(join(CACHE_DIR, `${k}.json`), "utf8")); } catch { return null; }
}
function cachePut(k, rec) {
  if (rec.body.length > MAX_STALE_BYTES) return;
  try { mkdirSync(CACHE_DIR, { recursive: true }); writeFileSync(join(CACHE_DIR, `${k}.json`), JSON.stringify(rec)); } catch {}
}

function healthRead() { try { return JSON.parse(readFileSync(HEALTH_FILE, "utf8")); } catch { return { hosts: {}, sources: {} }; } }
function healthWrite(h) {
  try { mkdirSync(dirname(HEALTH_FILE), { recursive: true }); writeFileSync(HEALTH_FILE, JSON.stringify(h, null, 1)); } catch {}
}
const pending = new Map(); // host -> counts for this process's run
/**
 * One record per finished request. `r2xx` and `h4xx` are counted from the status, separately from the
 * ladder's outcome: a 404 is an answer (outcome "ok") but, for a scout's feed, it is a broken source,
 * and the ledger has to be able to tell the two apart. Probes of arbitrary company domains (the gates)
 * pass `noHealth` and are never recorded: a dead careers page there is a finding, not a source outage.
 */
function note(host, outcome, status, extra = {}) {
  const p = pending.get(host) ?? { ok: 0, stale: 0, blocked: 0, error: 0, empty: 0, r2xx: 0, h4xx: 0 };
  p[outcome] = (p[outcome] ?? 0) + 1;
  if (status >= 200 && status < 300) p.r2xx++;
  else if (status >= 400 && status < 500 && status !== 403 && status !== 429) p.h4xx++;
  p.lastStatus = status; p.at = new Date().toISOString();
  Object.assign(p, extra);
  pending.set(host, p);
}
function flushHealth() {
  if (!pending.size) return;
  const h = healthRead();
  for (const [host, p] of pending) {
    const prev = h.hosts[host] ?? { consecutiveFailures: 0 };
    // A host is up for this run if anything answered 2xx. Otherwise the worst thing that happened names it.
    const state = p.r2xx > 0 ? (p.stale ? "stale" : "ok")
      : p.stale ? "stale" : p.blocked ? "blocked" : p.error ? "error" : p.h4xx ? "http" : p.empty ? "empty" : "ok";
    const good = state === "ok";
    // Append-only history for the board's Report tab; the ledger below keeps only the latest run.
    appendRun({ kind: "http", name: host, status: state, code: p.lastStatus, ok: p.ok, r2xx: p.r2xx, h4xx: p.h4xx, blocked: p.blocked, error: p.error, stale: p.stale });
    h.hosts[host] = {
      lastOutcome: state, lastStatus: p.lastStatus, lastRunAt: p.at,
      lastOkAt: good ? p.at : prev.lastOkAt ?? null,
      consecutiveFailures: good ? 0 : (prev.consecutiveFailures ?? 0) + 1,
      lastRun: { ok: p.ok, stale: p.stale, blocked: p.blocked, error: p.error, empty: p.empty, r2xx: p.r2xx, h4xx: p.h4xx },
    };
  }
  pending.clear();
  healthWrite(h);
}
process.on("exit", flushHealth); // sync write: scripts that call process.exit() still leave their ledger

/**
 * Sources report how many rows they yielded so a format change that parses to zero is visible even
 * when every HTTP call was a clean 200. Degraded = under 30% of the median of the last 8 runs.
 */
export function noteRows(name, n) {
  const h = healthRead();
  const s = h.sources[name] ?? { rows: [] };
  const hist = s.rows.slice(-8);
  const med = hist.length >= 3 ? [...hist].sort((a, b) => a - b)[Math.floor(hist.length / 2)] : null;
  const degraded = med != null && med > 0 && n < med * 0.3;
  h.sources[name] = { rows: [...hist, n].slice(-8), last: n, median: med, degraded, at: new Date().toISOString() };
  flushHealthInto(h);
  appendRun({ kind: "source", name, status: degraded ? "degraded" : "ok", rows: n });
  return { degraded, median: med };
}
function flushHealthInto(h) { healthWrite(h); }

export async function tlsFetch(url, init = {}) {
  const host = new URL(url).host;
  const pol = hostPolicy(host);
  const k = keyOf(url, init);
  const retries = LADDER_OFF ? 0 : pol.retries;
  // Liveness probes (`noStale`) must see the live answer: a cached "200" for a dead posting is a lie.
  const staleOk = pol.stale && !STALE_OFF && !init.noStale;
  const rec = init.noHealth ? () => {} : note;
  const profiles = [PROFILE, ...FALLBACK_PROFILES];

  let last = null;       // last raw result {status, headers, body, error}
  let attempts = 0;
  let pi = 0;            // profile index, advanced on a 403
  let sawChallenge = false;

  if (!LADDER_OFF && cooled.has(host)) {
    last = { status: 429, headers: { get: () => null }, body: "", cooled: true };
  } else {
    for (let a = 0; a <= retries; a++) {
      if (init.signal?.aborted) throw abortError();
      if (!LADDER_OFF) await paced(host, pol.minGapMs);
      attempts++;
      last = await sendRaw(url, { ...init, headers: browserHeaders(url, init, pol) }, profiles[pi]);
      const outcome = last.error ? "error" : classify(last.status, last.body, last.headers);
      last.outcome = outcome;
      if (last.error && DNS.test(last.code ?? "")) break;
      if (outcome === "ok") break;
      if (outcome === "blocked" && last.status === 200) { sawChallenge = true; break; } // challenge page: stop
      if (last.status === 429) {
        const ra = Number(last.headers.get?.("retry-after"));
        if (a === 0 && ra > 0 && ra <= 30) { await sleep(ra * 1000); continue; }
        cooled.add(host);
        break;
      }
      if (last.status === 403 || last.status === 401) {
        if (pi < profiles.length - 1 && process.env.JOBOPS_TLS !== "off") { pi++; continue; }
        break;
      }
      if (a < retries) await sleep(backoff(a));
    }
  }

  if (last?.outcome === "ok") {
    if (staleOk && last.status >= 200 && last.status < 300 && (init.method || "GET").toUpperCase() !== "HEAD") {
      cachePut(k, { url, status: last.status, ct: last.headers.get?.("content-type") ?? "", body: last.body, at: new Date().toISOString() });
    }
    rec(host, "ok", last.status);
    return finish(last, url, { outcome: "ok", attempts });
  }

  // Alternate endpoints for the same data, if the policy lists any. Never for a challenge page.
  if (!sawChallenge && !init._noAlt && !LADDER_OFF) {
    for (const alt of policy().alt[url] ?? []) {
      try {
        const r = await tlsFetch(alt, { ...init, _noAlt: true });
        if (r.outcome === "ok" && !r.stale) { rec(host, "ok", r.status); return r; }
      } catch {}
    }
  }

  // Last good copy, flagged. A blocked-by-challenge source is also eligible: stale beats nothing,
  // and the flag makes it visible.
  if (staleOk) {
    const c = cacheGet(k);
    if (c) {
      rec(host, "stale", last?.status ?? 0);
      return finish({ status: c.status, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? c.ct : null) }, body: c.body },
        url, { outcome: last?.outcome ?? "error", attempts, stale: true, staleAt: c.at });
    }
  }

  rec(host, last?.outcome ?? "error", last?.status ?? 0);
  if (!last || last.error) {
    // No HTTP answer at all and nothing cached: surface it like fetch would.
    const err = new Error(last?.error || "request failed");
    err.code = last?.code ?? "";
    err.cause = { code: last?.code ?? "" };
    throw err;
  }
  return finish(last, url, { outcome: last.outcome, attempts });
}

function finish(raw, url, extra) {
  const hdr = raw.headers;
  const getH = typeof hdr?.get === "function" ? (k) => hdr.get(k) : () => null;
  const body = raw.body ?? "";
  return {
    ok: raw.status >= 200 && raw.status < 300,
    status: raw.status,
    url: raw.url || url,
    headers: { get: getH, has: (k) => getH(k) != null },
    text: async () => body,
    json: async () => JSON.parse(body),
    outcome: extra.outcome, stale: !!extra.stale, staleAt: extra.staleAt ?? null, attempts: extra.attempts,
  };
}

/** One live request through the worker (or plain fetch). Never throws; failures come back as {error}. */
async function sendRaw(url, init, profile) {
  const w = start();
  if (!w) return plain(url, init);
  const id = ++w.seq;
  const result = new Promise((resolve) => w.pending.set(id, { resolve }));
  hold(w, true);
  let aborted = false;
  if (init.signal) {
    const onAbort = () => { aborted = true; w.pending.get(id)?.resolve({ error: "aborted" }); w.pending.delete(id); if (!w.pending.size) hold(w, false); };
    if (init.signal.aborted) onAbort(); else init.signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    w.proc.stdin.write(JSON.stringify({
      id, url, method: init.method || "GET", headers: init.headers || {}, body: init.body ?? null,
      timeout: 25, redirect: init.redirect !== "manual", impersonate: profile,
    }) + "\n");
  } catch { w.pending.delete(id); if (!w.pending.size) hold(w, false); return plain(url, init); }
  const m = await result;
  if (aborted) throw abortError();
  // No HTTP status means the transport failed (DNS, TLS, timeout): plain fetch is a fair second try.
  if (m.error) return plain(url, init);
  return { status: m.status, url: m.url, body: m.body ?? "", headers: { get: (k) => (m.headers || {})[String(k).toLowerCase()] ?? null } };
}

async function plain(url, init) {
  try {
    const r = await fetch(url, { ...init, headers: init.headers });
    const body = await r.text();
    return { status: r.status, url: r.url, body, headers: { get: (k) => r.headers.get(k) } };
  } catch (e) {
    if (e?.name === "AbortError") throw e;
    return { error: String(e?.message || e), code: e?.cause?.code ?? e?.code ?? "", status: 0, body: "", headers: { get: () => null } };
  }
}

/**
 * A 200 that is really a bot challenge (Cloudflare, Akamai/PerimeterX, Imperva, DDG anomaly).
 * Looks at the page's <title> and a few vendor-specific markers only: a bare "captcha" or
 * "access denied" appears in the scripts of normal pages (TokyoDev, Wellfound, Internshala), so
 * matching those words flags healthy pages. Callers stop on a hit.
 */
export function isChallenge(text = "") {
  const head = String(text).slice(0, 20000);
  const title = (head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim();
  if (/^(just a moment|attention required|access denied|are you a human|pardon our interruption|checking your browser|verify you are human|robot or human)/i.test(title)) return true;
  return /cf-chl-|\/cdn-cgi\/challenge-platform|_Incapsula_Resource|id=["']px-captcha|anomaly\.js|challenge-form|geo\.captcha-delivery\.com/i.test(head);
}

/** Flush the health ledger now (short scripts get this on exit anyway). */
export const flushHttpHealth = flushHealth;

/** Test hook: replace the policy without touching profile/http-policy.json. */
export function _setPolicy(p) { _policy = { defaults: { ...DEFAULTS, ...(p.defaults || {}) }, hosts: p.hosts || {}, alt: p.alt || {} }; cooled.clear(); nextFree.clear(); }
