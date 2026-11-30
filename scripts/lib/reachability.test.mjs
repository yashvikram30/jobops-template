#!/usr/bin/env node
/**
 * Backtest for the reachability filter.
 *
 * Two parts:
 *  1. Hand-written cases for the user's constraints (India citizen, in Tokyo, needs sponsorship abroad).
 *  2. A backtest over every graded lead in inbox/leads.md — the point is to confirm the
 *     filter does not blow away A/B leads. A false "blocked" on a good lead is the only
 *     expensive error here; a D lead surviving to the judgment pass costs nothing.
 *
 *   node scripts/lib/reachability.test.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reachability } from "./reachability.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const CASES = [
  // Walls that still hold for someone in Tokyo / India who needs sponsorship abroad.
  ["Remote (US) only", "blocked"],
  ["Remote is Americas & Europe only, excludes India", "blocked"],
  ["Hybrid Bay Area 1-2x/wk onsite, no US visa sponsorship", "blocked"],
  ["US citizen/visa only", "blocked"],
  ["We do not sponsor visas. Onsite Austin.", "blocked"],
  ["Remote, Americas and Europe only", "blocked"],
  ["Must be authorized to work in the US. No sponsorship available.", "blocked"],
  ["Remote (US, SF preferred) only", "blocked"],
  ["Remote - US. We are a globally distributed team across all time zones.", "blocked"],
  ["A fully distributed company. Apply from anywhere.", "open"],
  // Onsite and hybrid are NOT walls for the user (the old rules blocked all of these).
  ["ONSITE San Francisco, no remote option", "unknown"],
  ["ONSITE Manhattan 4 days/wk", "unknown"],
  ["Hybrid work from Lviv, in-person collaboration days", "unknown"],
  ["Onsite, Bengaluru, 5 days", "open"],
  ["Onsite Tokyo, hybrid 3 days a week", "unknown"],
  ["Tokyo, Japan. Visa sponsorship available.", "open"],
  ["Japan only. No visa sponsorship. Tokyo office.", "blocked"],
  ["Tokyo, Japan. Apply from abroad. No Japanese required.", "open"],
  ["Tokyo. Business Japanese required. Visa sponsorship available.", "blocked"],
  ["Tokyo. Fluent Japanese. Apply from abroad.", "blocked"],
  // Sponsorship and relocation are a positive signal.
  ["Will sponsor work authorization, onsite New York", "open"],
  ["Visa sponsorship available. Onsite London.", "open"],
  ["Relocation assistance provided. Berlin office.", "open"],
  ["We sponsor visas for the right candidate, Toronto", "open"],
  ["No visa sponsorship available, relocation assistance not offered, Austin TX", "blocked"],
  // India, remote, worldwide.
  ["Remote (India-based), founding equity", "open"],
  ["Remote Worldwide, full-time", "open"],
  ["Hybrid - Mumbai / Remote (India)", "open"],
  ["remote, paid, top Indian fintechs are paying users", "open"],
  ["Full Stack Engineer, React/Next + Node/Python, Remote-India", "open"],
  ["Remote worldwide. Solidity, Node, blockchain.", "open"],
  // Silence is not a wall.
  ["Agent-trace capture and eval infra. Apply at hello@acme.example", "unknown"],
];

let pass = 0;
const fails = [];
for (const [text, expected] of CASES) {
  const r = reachability({ text });
  if (r.status === expected) pass++;
  else fails.push({ text, expected, got: r });
}
console.log(`unit cases: ${pass}/${CASES.length}`);
for (const f of fails) console.log(`  FAIL  want ${f.expected}, got ${f.got.status} (${f.got.reason})  <- ${f.text}`);

// ---- Backtest over the real corpus.
const leads = readFileSync(join(ROOT, "inbox", "leads.md"), "utf8")
  .split("\n")
  .filter((l) => l.startsWith("- ["))
  .map((l) => ({ grade: (l.match(/\| ([A-F]) \| posted/) || [])[1], line: l }))
  .filter((l) => l.grade);

const tally = {};
for (const { grade, line } of leads) {
  const s = reachability({ text: line }).status;
  (tally[grade] ??= { open: 0, blocked: 0, unknown: 0 })[s]++;
}

if (leads.length === 0) {
  console.log("\nbacktest: inbox/leads.md has no graded leads yet, skipping (it starts empty). It becomes the\nregression check once real A/B leads exist.");
  if (fails.length) { console.log("\nFAILED"); process.exit(1); }
  console.log("\nOK");
  process.exit(0);
}

console.log("\nbacktest over inbox/leads.md (grade -> what the filter would have done):");
console.log("  grade   open  blocked  unknown   total");
for (const g of ["A", "B", "C", "D", "F"]) {
  const t = tally[g];
  if (!t) continue;
  const total = t.open + t.blocked + t.unknown;
  console.log(`    ${g}    ${String(t.open).padStart(5)} ${String(t.blocked).padStart(8)} ${String(t.unknown).padStart(8)} ${String(total).padStart(7)}`);
}

const good = ["A", "B"].reduce((n, g) => n + (tally[g]?.blocked ?? 0), 0);
const goodTotal = ["A", "B"].reduce((n, g) => {
  const t = tally[g];
  return n + (t ? t.open + t.blocked + t.unknown : 0);
}, 0);
const junkDropped = ["D", "F"].reduce((n, g) => n + (tally[g]?.blocked ?? 0), 0);
const junkTotal = ["D", "F"].reduce((n, g) => {
  const t = tally[g];
  return n + (t ? t.open + t.blocked + t.unknown : 0);
}, 0);

console.log(`\n  A/B leads the filter would have wrongly dropped: ${good}/${goodTotal}  <- must stay at 0`);
console.log(`  D/F leads dropped before costing a judgment pass: ${junkDropped}/${junkTotal} (${Math.round((100 * junkDropped) / junkTotal)}%)`);

if (fails.length || good > 0) {
  console.log("\nFAILED");
  process.exit(1);
}
console.log("\nOK");
