#!/usr/bin/env node
/**
 * followups.mjs — print overdue and upcoming follow-ups. Run at the start of any session
 * (CLAUDE.md tells Claude to). The Actions workflow also opens Issues for overdue ones;
 * this is the instant local view.
 *
 * Reads the canonical state from lib/state.mjs rather than re-parsing tracker.md. The old
 * inline parser did `statusRaw.split(" ")[0]`, which turned "**ghosted 2026-08-11**" into
 * "**ghosted" — a value matching no known status, so the row fell through every branch and
 * the application vanished from the queue. Bold markdown was enough to hide an application.
 * It also dropped any row whose follow-up cell was prose ("+7d from send", "needs manual
 * check (LinkedIn, not email)") because it only matched a leading date, so those rows had no
 * clock and no way to ever surface. Both classes are now printed, not skipped.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadState, STATUSES } from "./lib/state.mjs";

// The 90-day backstop runs first, so the queue below is already net of what it ghosted. It only
// prints when it changed something (see age-out.mjs for the rule and its edges).
try {
  const out = execFileSync("node", [fileURLToPath(new URL("./age-out.mjs", import.meta.url)), "--apply", "--quiet"], { encoding: "utf8" }).trim();
  if (out) console.log(`Aged out (90 days with no update):\n${out.replace(/^/gm, "  ")}\n`);
} catch (e) {
  console.log(`age-out failed, skipped: ${String(e.message).split("\n")[0]}\n`);
}

const state = loadState();
const today = state.today;
const soon = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);

const overdue = [], upcoming = [], unclocked = [], drafts = [], ticked = [];

for (const c of state.companies.values()) {
  // Closed outcomes have no clock: rejected/ghosted/offer are terminal, hold is deliberate.
  // awaiting-connection has no channel to message through yet; needs-review is an unrecognized
  // status that must not run a guessed clock (see state.mjs's STATUSES comments).
  if (["rejected", "ghosted", "offer", "closed", "hold", "skipped", "lead",
       "awaiting-connection", "needs-review"].includes(c.status)) continue;

  // Lifecycle per CLAUDE.md step 8: sent + 7 silent days → 2nd touch; followed-up + 7 → ghost.
  const action =
    c.status === "followed-up" ? "ACTION: no reply after follow-up → mark ghosted, move on"
    : c.status === "sent" ? "ACTION: draft follow-up now (Gmail draft if address known), set followed-up +7d"
    : c.status === "drafted" ? "ACTION: draft is written and waiting on the user to send"
    : "ACTION: check thread, decide next step";
  // A drafted row carries follow-up "none", so the clock below skips it, and a finished draft that
  // nobody sent was invisible to every session start. List it, oldest first, with how long it has waited.
  // A lead already ticked [d] on the board while the tracker still says "drafted" is a different
  // state: he has said it went out, but no follow-up clock exists. Do not call it unsent.
  if (c.status === "drafted") ((c.leads || []).some((l) => l.box === "d") ? ticked : drafts).push({ c, age: c.daysSince ?? 0 });
  const row = `${c.display} (${c.role || "role not recorded"}) — ${c.channel || "channel not recorded"}, ` +
    `applied ${c.applied || "date not recorded"}, status: ${c.status}`;

  if (c.followUpManual) {
    unclocked.push(`${row}, follow-up: "${c.followUpManual}"\n      ${action}`);
  } else if (!c.followUp) {
    continue;
  } else if (c.followUp <= today) {
    overdue.push(`${row}, due: ${c.followUp}\n      ${action}`);
  } else if (c.followUp <= soon) {
    upcoming.push(`${row}, due: ${c.followUp}`);
  }
}

const bullet = (rows) => rows.map((r) => "  - " + r).join("\n");
if (overdue.length) console.log(`⚠️  OVERDUE follow-ups:\n${bullet(overdue)}`);
if (upcoming.length) console.log(`${overdue.length ? "\n" : ""}Upcoming (next 3 days):\n${bullet(upcoming)}`);
if (unclocked.length) {
  console.log(`${overdue.length || upcoming.length ? "\n" : ""}No clock (follow-up column is prose, so these can never come due on their own):\n${bullet(unclocked)}`);
}
if (!overdue.length && !upcoming.length && !unclocked.length) console.log("No follow-ups due. ✓");

// Drafted and waiting on the user: the work is done, the send is not. Oldest first, because a posting
// decays and a founder stops reading. This is a nudge, never an action: nothing is sent for him.
if (drafts.length) {
  drafts.sort((a, b) => b.age - a.age);
  console.log(`\nDrafted, NOT sent (${drafts.length}), oldest first. These have no clock, so nothing else will remind you:`);
  for (const { c, age } of drafts) {
    console.log(`  - ${c.display} (${c.grade || "?"}) — ${c.role || "role not recorded"}, drafted ${c.since || "?"} (${age}d ago)`);
  }
}

if (ticked.length) {
  console.log(`\nMarked done on the board but the tracker still says "drafted" (${ticked.length}), so no follow-up clock is running:`);
  for (const { c } of ticked) console.log(`  - ${c.display} (${c.grade || "?"}), ticked done, drafted ${c.since || "?"}. Confirm it went out, then set the row to sent with a follow-up in 7 days.`);
}

// Replies come from Gmail, which a script cannot read. Say so every run, so "no follow-ups due"
// is never mistaken for "nobody replied".
console.log("\nReplies are not checked here (Gmail is MCP-only): run /check-replies before acting on any of the above.");

// Drift is surfaced here too: a session that starts by trusting this queue should be told
// immediately if the stores behind it disagree, rather than finding out days later.
if (state.drift.length) {
  console.log(`\n${state.drift.length} state drift item${state.drift.length > 1 ? "s" : ""} — run: node scripts/reconcile.mjs`);
}
