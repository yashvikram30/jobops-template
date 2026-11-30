/**
 * run-log.mjs — the append-only history of what each JobOps run touched.
 *
 * `.cache/source-health.json` keeps only the latest run per host, so it cannot answer "what did
 * Tuesday's run reach and how did it go". This log can: one JSON line per (run, host or channel),
 * in inbox/run-log.jsonl so backup.mjs commits it. The Report tab on the board reads it here.
 * Same rule as state.mjs: don't re-parse this file in a new script, add to this module.
 *
 *   kind "http"     a host reached through lib/http.mjs (status ok|stale|blocked|error|http|empty)
 *   kind "source"   a scout's row count for the run
 *   kind "browser"  a Chrome/MCP channel logged by scripts/log-run.mjs (status ok|partial|failed)
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { today } from "./today.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const file = () => process.env.JOBOPS_RUNLOG || join(ROOT, "inbox", "run-log.jsonl");

/** One id per process, so lines from the same script run group together. */
export const RUN_ID = `${new Date().toISOString().slice(11, 19).replace(/:/g, "")}-${process.pid}`;
export const RUN_SCRIPT = (process.argv[1] || "").split("/").pop() || "node";

export function appendRun(entry) {
  try {
    const f = file();
    mkdirSync(dirname(f), { recursive: true });
    const now = new Date();
    appendFileSync(f, JSON.stringify({ date: today(now), at: now.toISOString(), run: `${today(now)}-${RUN_ID}`, script: RUN_SCRIPT, ...entry }) + "\n");
  } catch { /* logging must never break a scout */ }
}

/** Every logged line, oldest first. `days` keeps only the last N local days. */
export function readRuns({ days } = {}) {
  const f = file();
  if (!existsSync(f)) return [];
  const rows = [];
  for (const l of readFileSync(f, "utf8").split("\n")) {
    if (!l.trim()) continue;
    try { rows.push(JSON.parse(l)); } catch { /* skip a torn line */ }
  }
  if (!days) return rows;
  const cutoff = today(new Date(Date.now() - days * 864e5));
  return rows.filter((r) => r.date >= cutoff);
}

/** Lines grouped by run, newest run first: [{ run, date, at, script, rows: [...] }]. */
export function groupByRun(rows) {
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.run)) m.set(r.run, { run: r.run, date: r.date, at: r.at, script: r.script, rows: [] });
    m.get(r.run).rows.push(r);
  }
  return [...m.values()].sort((a, b) => (b.at > a.at ? 1 : -1));
}
