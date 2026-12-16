#!/usr/bin/env node
/**
 * mark-processed.mjs — record a decision on a lead (or signal) and close its GitHub issue to
 * match.
 *
 *   node scripts/mark-processed.mjs "airCFO"               # DONE: applied / pipeline went out
 *   node scripts/mark-processed.mjs "Cora AI" --skip       # SKIP: decided not to apply
 *   node scripts/mark-processed.mjs acme --reason "..."   # custom close comment
 *   node scripts/mark-processed.mjs orbit --no-close       # update leads.md only
 *
 *   node scripts/mark-processed.mjs "30 Sundays" --signals --promote  # signal → applications/
 *   node scripts/mark-processed.mjs "Raghu Vamsi" --signals --skip    # signal → not pursuing
 *
 * Leads live in inbox/leads.md as markdown checkboxes. The box state is the decision:
 *   [ ] = still on the pile        [d] = done / applied (pipeline went out)
 *   [x] = decided not to apply
 * This script sets that state AND closes the matching GitHub Issue /job-scout opened for the
 * lead (mapped HN post id → issue number via inbox/.issued.json), with the right close reason:
 *   done  → [d], stamp "✓ processed <date>", issue closed as "completed"
 *   --skip → [x], stamp "✗ skipped <date>",  issue closed as "not planned"
 * so an open issue always means an undecided [ ] lead — that's the "what's left" board.
 *
 * With --signals, the same box-state logic runs against inbox/signals.md instead, with a third
 * state: [>] = promoted (moved into applications/{company}/ for deep research). Promoting does
 * NOT close the signal's GitHub issue — the decision that closes it is the eventual leads.md
 * outcome, so promoting only leaves a comment. "done" mode isn't valid on signals (a signal
 * isn't applied-to, only promoted or skipped) — pass --promote or --skip explicitly.
 *
 * Never fails the local mark because GitHub was unreachable — the box always updates; a GitHub
 * problem is a warning. Reversible: reset the box char, `gh issue reopen <n>`.
 */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { today } from "./lib/today.mjs";
import { moveJob as txMove, lineHash } from "./lib/transitions.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LEADS = join(ROOT, "inbox", "leads.md");
const SIGNALS = join(ROOT, "inbox", "signals.md");

const args = process.argv.slice(2);
const noClose = args.includes("--no-close");
const skip = args.includes("--skip");
const onSignals = args.includes("--signals");
const promote = args.includes("--promote");
const reasonIdx = args.indexOf("--reason");
const reasonValIdx = reasonIdx === -1 ? -1 : reasonIdx + 1;
const reason = reasonIdx !== -1 ? args[reasonValIdx] : (skip ? "decided not to apply" : "pipeline run — applied");
const query = args.filter((a, i) => !a.startsWith("--") && i !== reasonValIdx).join(" ").trim();
if (!query) {
  console.error('Usage: node scripts/mark-processed.mjs "<company>" [--skip] [--reason "..."] [--no-close]');
  console.error('       node scripts/mark-processed.mjs "<company>" --signals [--promote|--skip]');
  process.exit(1);
}
if (onSignals && !promote && !skip) {
  console.error('Signals need an explicit decision: add --promote (moving to applications/) or --skip.');
  process.exit(1);
}

// Reminder (never blocks): closing or passing a job should leave a note in the company playbook first.
if (!onSignals && !promote) {
  const r = spawnSync("node", [join(ROOT, "scripts", "company-playbook.mjs"), "recorded", query], { encoding: "utf8" });
  if (r.status !== 0) console.warn(`⚠ ${(r.stdout || r.stderr || "").trim()}`);
}

const FILE = onSignals ? SIGNALS : LEADS;
const fileLabel = onSignals ? "signals.md" : "leads.md";

// The decision → box char, stamp, and GitHub close reason all in one place.
const mode = skip
  ? { char: "x", stamp: "✗ skipped", ghReason: "not planned", word: "skipped", close: true }
  : promote
  ? { char: ">", stamp: "→ promoted", ghReason: null, word: "promoted", close: false }
  : { char: "d", stamp: "✓ processed", ghReason: "completed", word: "processed", close: true };

const stampDate = today();
const lines = readFileSync(FILE, "utf8").split("\n");
const q = query.toLowerCase();

// A tracked line: "- [ ] **Company** — ... | ... | HN: ...item?id=NNN | ..." (leads) or
// "- [ ] **Company** — A | date | Source: https://... | why: ..." (signals).
const trackedRe = /^(\s*- \[)([ xX>dD])(\] \*\*(.+?)\*\*)(.*)$/;
const matches = [];
lines.forEach((line, i) => {
  const m = line.match(trackedRe);
  if (m && m[4].toLowerCase().includes(q)) matches.push({ i, m, line });
});

// An exact name beats a substring: "Orbit" must not be ambiguous with "Orbit Wallets" when one
// entry is literally called Orbit. Only fall back to substring matches when no name is exact.
const exact = matches.filter(({ m }) => m[4].toLowerCase() === q);
if (matches.length > 1 && exact.length === 1) matches.splice(0, matches.length, exact[0]);

if (matches.length === 0) {
  console.error(`No entry in inbox/${fileLabel} matches "${query}". Check the **bold company name**.`);
  process.exit(1);
}
if (matches.length > 1) {
  console.error(`"${query}" matches ${matches.length} entries — be more specific:`);
  matches.forEach(({ m }) => console.error(`  • ${m[4]}`));
  process.exit(1);
}

const { i, m, line } = matches[0];

// The write itself goes through scripts/lib/transitions.mjs (lock, all-or-nothing, journal, GitHub
// issue step), pinned to the exact line that was matched above. Substring matching above stays
// because the skills and the user type short names; the engine never guesses.
const to = skip ? "passed" : promote ? "promoted" : "applied";
const result = txMove({
  company: m[4], to, source: onSignals ? "signals" : "leads", scope: "lead",
  leadHash: lineHash(line), reason: args[reasonIdx + 1] && reasonIdx !== -1 ? reason : undefined,
  noGithub: noClose, today: stampDate,
});
if (!result.ok) {
  console.error(`${result.code}: ${result.message}`);
  process.exit(1);
}
if (result.noop) console.log(`Already marked [${mode.char}] (${mode.word}): ${m[4]}.`);
else console.log(`Marked [${mode.char}] in ${fileLabel}: ${m[4]} (${mode.stamp} ${stampDate}).`);
const gh = result.github;
if (gh) {
  if (gh.action === "closed") console.log(`  Closed GitHub issue #${gh.issue} as "${gh.reason}".`);
  else if (gh.action === "failed") console.warn(`  WARNING: ${gh.warning}`);
  else if (gh.note) console.log(`  GitHub issue #${gh.issue}: ${gh.note}.`);
} else if (!noClose) console.log("  note: no GitHub issue tracked for this entry.");
for (const w of result.warnings || []) if (!/could not update issue/.test(w)) console.warn(`  WARNING: ${w}`);
