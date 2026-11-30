#!/usr/bin/env node
/**
 * age-out.mjs — the 90-day backstop: an application nobody has touched in three months is
 * `ghosted`, and its regenerable files are pruned.
 *
 *   node scripts/age-out.mjs                       # dry run: list what would change
 *   node scripts/age-out.mjs --apply               # ghost the rows, then prune their folders
 *   node scripts/age-out.mjs --days 60 --today 2027-01-15   # what-if (dry run only makes sense)
 *
 * Why it exists: the normal lifecycle (sent +7d → followed-up +7d → ghosted) only fires when
 * somebody advances a row. A row nobody advances sits in `sent` forever and keeps showing up as
 * "waiting". This catches those.
 *
 * Rule, and its edges:
 *   - Candidates are rows whose status is sent, followed-up, replied, screening, interview or
 *     awaiting-connection. "Last update" is the date written inside the status cell
 *     ("sent 2026-10-08"), falling back to the row's date column.
 *   - 90 days or more since that date → status `ghosted <today>`, follow-up `none`, and one
 *     sentence appended to the notes cell. Nothing else in the row is touched; the edit is two
 *     cells and a note, found through `loadTracker`, the same surgical shape the board uses.
 *   - `offer`, `rejected`, `ghosted`, `closed`, `skipped` are never touched.
 *   - `hold` and `drafted` are NOT ghosted: nobody was silent, the user never sent. They are only
 *     listed as stale, because "ghosted" must keep meaning "they went quiet on us".
 *   - After ghosting, `prune-closed.mjs --apply` runs, which removes only regenerable files
 *     (PDFs that rebuild from their .md, pack.json, stack-probe.json) and keeps the dossier,
 *     tech-read, outreach, resume.md and log. Git history keeps everything else.
 *
 * Gmail is MCP-only, so a script cannot see a reply that was never logged. That is the
 * residual risk: a reply sitting in the inbox for 90 days without anyone logging it. Session
 * start runs /check-replies for that reason, and a ghosted row is a one-cell edit to revert.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT, loadTracker, TODAY } from "./lib/state.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const val = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const apply = flag("--apply");
const quiet = flag("--quiet");
const days = Number(val("--days", 90));
const today = val("--today", TODAY());

const AGEABLE = new Set(["sent", "followed-up", "replied", "screening", "interview", "awaiting-connection"]);
const STALE_ONLY = new Set(["hold", "drafted"]);
const dayNumber = (iso) => Math.floor(Date.UTC(...iso.split("-").map((n, i) => (i === 1 ? n - 1 : +n))) / 864e5);
const age = (iso) => dayNumber(today) - dayNumber(iso);

const rows = loadTracker();
const ghost = [], stale = [];
for (const r of rows) {
  const last = r.statusDate || (/^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null);
  if (!last || !r.status) continue;
  if (AGEABLE.has(r.status) && age(last) >= days) ghost.push({ r, last, n: age(last) });
  else if (STALE_ONLY.has(r.status) && age(last) >= days) stale.push({ r, last, n: age(last) });
}

if (!ghost.length && !stale.length) {
  if (!quiet) console.log(`age-out: nothing is ${days}+ days silent. ✓`);
  process.exit(0);
}

for (const { r, last, n } of ghost) {
  console.log(`${apply ? "ghosted" : "would ghost"}  ${r.company}  (${r.status} ${last}, ${n} days silent)`);
}
for (const { r, last, n } of stale) {
  console.log(`stale, not ghosted  ${r.company}  (${r.status} ${last}, ${n} days; never sent, so it stays the user's call)`);
}

if (apply && ghost.length) {
  const file = join(ROOT, "applications/tracker.md");
  const lines = readFileSync(file, "utf8").split("\n");
  for (const { r, last, n } of ghost) {
    const cells = lines[r.line].split("|");
    if (cells.length < 11) { console.log(`  refusing to edit line ${r.line + 1}: ${cells.length} cells`); continue; }
    cells[8] = ` ghosted ${today} `;
    cells[9] = " none ";
    cells[10] = `${cells[10].replace(/\s+$/, "")} **Auto-ghosted ${today}: no update since ${last} (${n} days, the ${days}-day rule in scripts/age-out.mjs).** `;
    lines[r.line] = cells.join("|");
  }
  writeFileSync(file, lines.join("\n"));
  console.log("");
  execFileSync("node", [join(ROOT, "scripts/prune-closed.mjs"), "--apply"], { stdio: "inherit" });
} else if (!apply && ghost.length) {
  console.log(`\nRe-run with --apply to ghost ${ghost.length} row(s) and prune their folders.`);
}
