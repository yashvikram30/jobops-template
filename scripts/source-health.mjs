#!/usr/bin/env node
/**
 * Source health, from the ledger lib/http.mjs writes (.cache/source-health.json).
 *
 *   node scripts/source-health.mjs           # print what is wrong; silent-ish when all is well
 *   node scripts/source-health.mjs --all     # every host and source
 *   node scripts/source-health.mjs --json
 *
 * Two different failures, on purpose:
 *   hosts    the HTTP layer: blocked / error / stale / consecutive failures per host
 *   sources  the row count: a source whose last run returned under 30% of its recent median is
 *            "degraded" even if every request was a clean 200 (a format change parses to zero rows)
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILE = join(ROOT, ".cache", "source-health.json");
const all = process.argv.includes("--all");
const asJson = process.argv.includes("--json");

if (!existsSync(FILE)) { console.log("No source health yet: it is written by the first scout run."); process.exit(0); }
const h = JSON.parse(readFileSync(FILE, "utf8"));

const hostRows = Object.entries(h.hosts ?? {}).map(([host, v]) => ({ host, ...v }));
const srcRows = Object.entries(h.sources ?? {}).map(([name, v]) => ({ name, ...v }));
const badHosts = hostRows.filter((r) => r.lastOutcome !== "ok" || r.consecutiveFailures > 0);
const badSrc = srcRows.filter((r) => r.degraded);

if (asJson) { console.log(JSON.stringify({ hosts: hostRows, sources: srcRows, badHosts: badHosts.length, degraded: badSrc.length }, null, 1)); process.exit(0); }

const ago = (iso) => { if (!iso) return "never"; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 90 ? `${m}m ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };

console.log(`SOURCE HEALTH — ${hostRows.length} hosts, ${srcRows.length} sources tracked`);
for (const r of (all ? hostRows : badHosts)) {
  const lr = r.lastRun ?? {};
  const state = r.lastOutcome === "ok" ? "ok" : r.lastOutcome.toUpperCase();
  console.log(`  ${state.padEnd(8)} ${r.host.padEnd(30)} last status ${String(r.lastStatus).padEnd(4)} · ${r.consecutiveFailures} runs failing · last ok ${ago(r.lastOkAt)} · 2xx ${lr.r2xx ?? 0} · 4xx ${lr.h4xx ?? 0} · blocked ${lr.blocked ?? 0} · err ${lr.error ?? 0} · stale ${lr.stale ?? 0}`);
}
for (const r of (all ? srcRows : badSrc)) {
  console.log(`  ${(r.degraded ? "DEGRADED" : "ok").padEnd(8)} ${r.name.padEnd(30)} last ${String(r.last).padStart(5)} rows vs median ${r.median ?? "n/a"} (${ago(r.at)})`);
}
if (!all && !badHosts.length && !badSrc.length) console.log("  all hosts answered and every source is at its usual size.");
