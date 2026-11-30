#!/usr/bin/env node
/**
 * Log a browser/MCP channel run (X, LinkedIn, Naukri, Alumni, Cold, Gmail...) into inbox/run-log.jsonl so the
 * board's Report tab shows it. HTTP hosts are logged automatically by lib/http.mjs.
 *
 *   node scripts/log-run.mjs "LinkedIn" ok|partial|failed [--note "why"]
 */
import { appendRun } from "./lib/run-log.mjs";

const [name, status = "ok", ...rest] = process.argv.slice(2);
if (!name || !/^(ok|partial|failed)$/.test(status)) {
  console.error('usage: node scripts/log-run.mjs "<channel>" ok|partial|failed [--note "..."]');
  process.exit(1);
}
const i = rest.indexOf("--note");
appendRun({ kind: "browser", name, status, note: i >= 0 ? rest[i + 1] ?? "" : "" });
console.log(`logged ${name}: ${status}`);
