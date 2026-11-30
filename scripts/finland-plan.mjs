#!/usr/bin/env node
/**
 * finland-plan.mjs: the Work in Finland channel's search plan and title triage (the user, 2026-11-08). The browser half of /jobsearch
 * runs it before /finland-scout, so every run uses different terms.
 *
 *   node scripts/finland-plan.mjs                  # 8 queries, recorded in inbox/.finland-log.json
 *   node scripts/finland-plan.mjs --n 10           # a different size (2 to 12)
 *   node scripts/finland-plan.mjs --dry            # print a plan without recording it
 *   node scripts/finland-plan.mjs --coverage       # what the last 7 days covered
 *   node scripts/finland-plan.mjs --triage rows.json   # judge the titles read from the pages ("-" reads stdin)
 *
 * It prints URLs and opens nothing: the session loads each in his own Chrome, one at a time, and reads the cards (see the skill).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { today } from "./lib/today.mjs";
import { planRun, coverage, triageRows } from "./lib/finland-terms.mjs";
import { atomicWrite, withLock } from "./lib/transitions.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOG = join(ROOT, "inbox", ".finland-log.json");
const argv = process.argv.slice(2);
const has = (n) => argv.includes(`--${n}`);
const val = (n, d) => { const i = argv.indexOf(`--${n}`); return i === -1 ? d : argv[i + 1]; };
const readLog = () => { try { return existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : null; } catch { return null; } };

if (has("coverage")) {
  const c = coverage(readLog(), today());
  console.log(`Work in Finland: ${c.ran} of ${c.cells} cells have run at least once, ${c.recent} in the last 7 days, ${c.never} never; ${c.recentTerms} of ${c.allTerms} different terms used this week; ${c.runs} runs remembered.`);
  process.exit(0);
}

if (has("triage")) {
  const src = val("triage", "-");
  let text;
  try { text = src === "-" ? readFileSync(0, "utf8") : readFileSync(join(process.cwd(), src), "utf8"); } catch (e) { console.error(`could not read ${src}: ${e.message}`); process.exit(1); }
  let rows;
  try { rows = JSON.parse(text); } catch { console.error("the rows are not valid JSON: expected [{title, employer, city, href}]"); process.exit(1); }
  const r = triageRows(rows);
  console.log(JSON.stringify({ keep: r.keep, dropped: r.dropped.map((d) => ({ title: d.title, employer: d.employer, reason: d.reason })), counts: { read: r.keep.length + r.dropped.length, keep: r.keep.length, entry: r.keep.filter((k) => k.level === "entry").length, dropped: r.dropped.length } }, null, 2));
  process.exit(0);
}

const n = Number(val("n", 8));
const { queries, log } = planRun({ log: readLog(), today: today(), n });
console.log(`WORK IN FINLAND plan, ${today()}: ${queries.length} searches, one at a time in his browser. Each is a single term (the site matches a phrase in the title, company or city).`);
queries.forEach((q, i) => console.log(`${String(i + 1).padStart(2)}. [${q.kind}${q.family === "level" ? "" : `, ${q.family}`}] ${q.term}${q.category ? `  (${q.category})` : ""}\n    ${q.url}`));
console.log("\nRead page 1 of each, and page 2 (&page=2) only when page 1 has 12 cards and its titles are still on target. Cards: title, employer, city, apply link.");
if (!has("dry")) {
  const r = withLock(ROOT, () => { mkdirSync(join(ROOT, "inbox"), { recursive: true }); atomicWrite(LOG, JSON.stringify(log, null, 2) + "\n"); return { ok: true }; });
  if (!r.ok) console.error(`note: the plan log was not saved (${r.message})`);
  else console.log(`(recorded in inbox/.finland-log.json: the next run starts with whatever is stalest)`);
}
