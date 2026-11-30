#!/usr/bin/env node
/**
 * Regression test for scripts/consistency.mjs. Each case reproduces a failure from 2026-10-10 in a
 * throwaway copy of the repo layout (scripts/ copied next to synthetic applications/ and inbox/), so
 * it never touches the real files. state.mjs finds its ROOT relative to itself, which is why the copy
 * works. If a check stops catching its failure, this goes red.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
let failures = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
  if (!ok) failures++;
};

const HEADER = "| date | company | role | grade | channel | framing | ats | status | next follow-up | notes |\n|------|---|---|---|---|---|---|---|---|---|\n";
const row = (co, status, follow) => `| 2026-10-10 | ${co} | Intern | B | email | x | n/a | ${status} | ${follow} | n |\n`;

function scenario({ tracker = "", leads = "", cards = [], state = {}, folders = [] }) {
  const root = mkdtempSync(join(tmpdir(), "consistency-"));
  cpSync(HERE, join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, "applications"), { recursive: true });
  mkdirSync(join(root, "inbox"), { recursive: true });
  for (const f of folders) { mkdirSync(join(root, "applications", f), { recursive: true }); for (const n of ["dossier.md", "resume.md", "outreach.md"]) writeFileSync(join(root, "applications", f, n), "x"); }
  writeFileSync(join(root, "applications/tracker.md"), HEADER + tracker);
  writeFileSync(join(root, "inbox/leads.md"), "## Active\n\n" + leads);
  writeFileSync(join(root, "inbox/actions.json"), JSON.stringify({ items: cards }));
  writeFileSync(join(root, "inbox/.actions-state.json"), JSON.stringify({ complete: {}, failed: {}, ...state }));
  let out;
  try { out = execFileSync("node", [join(root, "scripts/consistency.mjs"), "--json"], { encoding: "utf8" }); }
  catch (e) { out = e.stdout; }
  rmSync(root, { recursive: true, force: true });
  const j = JSON.parse(out);
  return { errors: j.errors.map((e) => e.check), warnings: j.warnings.map((w) => w.check) };
}

const card = (extra) => ({ id: "c1", kind: "action", subkind: "ready", company: "Acme", grade: "B", steps: ["send"], onDone: { tracker: { company: "Acme", status: "sent", followUp: "+7d" } }, ...extra });

console.log("A clean state raises nothing:");
check("sent row with a follow-up date", scenario({ tracker: row("Acme", "sent 2026-10-10", "2026-10-17") }).errors, []);

console.log("\nTicked as sent on the board, but nothing in the tracker (the Poly.AI / NextCo bug):");
check("no tracker row", scenario({ cards: [card()], state: { complete: { c1: "done" } } }).errors, ["ticked-but-unrecorded"]);
check("tracker still says drafted", scenario({ tracker: row("Acme", "drafted 2026-10-10", "none"), cards: [card()], state: { complete: { c1: "done" } } }).errors, ["ticked-but-unrecorded"]);

console.log("\nA sent row nothing will chase:");
check("blank follow-up cell", scenario({ tracker: row("Acme", "sent 2026-10-10", "") }).errors, ["follow-up-clock"]);
check("follow-up none is allowed", scenario({ tracker: row("Acme", "sent 2026-10-10", "none") }).errors, []);

console.log("\nThe same posting twice (the Pixelco / Aeroco insert):");
const L = (n, extra) => `- [ ] **Pixelco** — Fresher SWE ${n} | C | posted 2026-10-08 | X: https://x.com/${n} | why: ok ${extra}\n`;
check("same link twice is an error", scenario({ leads: L("a", "") + L("a", "again") }).errors, ["duplicate-lead"]);
check("two different postings raise nothing", scenario({ leads: L("a", "") + L("b", "") }).errors, []);

console.log("\nA write-back that failed must be visible (the Orbit pass):");
check("failed write-back recorded", scenario({ state: { failed: { c1: "NOT recorded: matches 2 entries" } } }).errors, ["failed-writeback"]);

console.log("\nA stale send card:");
check("open ready card for an already-sent company", scenario({ tracker: row("Acme", "sent 2026-10-10", "2026-10-17"), cards: [card()] }).warnings.includes("stale-card"), true);

console.log("\nHand-written draft cards and bad card-meta entries are flagged:");
check("an open hand-written ready card", scenario({ leads: "- [ ] **Acme** — Intern | B | posted 2026-10-01 | https://x | why: ok\n", cards: [card()], folders: ["acme"] }).warnings.includes("hand-written-draft-card"), true);
check("a hand-written card with no derivable folder is fine (a DM draft)", scenario({ leads: "- [ ] **Acme** — Intern | B | posted 2026-10-01 | https://x | why: ok\n", cards: [card()] }).warnings.includes("hand-written-draft-card"), false);

console.log(failures === 0 ? "\nPASS — 0 failures\n" : `\nFAIL — ${failures} failure(s)\n`);
process.exit(failures === 0 ? 0 : 1);
