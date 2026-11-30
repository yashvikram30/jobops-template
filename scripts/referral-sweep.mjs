#!/usr/bin/env node
/**
 * referral-sweep.mjs — the referral lane's failure rules, applied to inbox/referrals.md (the user, 2026-11-04).
 *
 *   node scripts/referral-sweep.mjs            dry run: print what it would change
 *   node scripts/referral-sweep.mjs --apply    write the changes
 *   node scripts/referral-sweep.mjs --json     the plan as JSON (the Work now page reads the same plan in-process)
 *   node scripts/referral-sweep.mjs --today YYYY-MM-DD   pretend it is that day
 *
 * The rules live in sweepReferrals() in lib/referrals.mjs (and are tested in lib/referrals.sweep.test.mjs):
 *   - waiting 24 hours or more with no reply: the person becomes `no-reply` and the next queued person is the active backup;
 *   - a person in state `referred`, or a line tagged [job-closed], ends the lane: everyone else open for that job is `dropped`;
 *   - nobody left to try: apply directly (the board's lane says so).
 * It trusts the dates in the file. The /jobsearch session reads LinkedIn first (Sent invitations, message threads) and
 * corrects states and dates, so this runs on what actually happened. It sends nothing and contacts nobody.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadReferrals, sweepReferrals } from "./lib/referrals.mjs";
import { ROOT } from "./lib/state.mjs";
import { today as localToday } from "./lib/today.mjs";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const asJson = args.includes("--json");
const ti = args.indexOf("--today");
const today = ti >= 0 ? args[ti + 1] : localToday();

const people = loadReferrals();
const plan = sweepReferrals(people, today);

if (asJson) {
  console.log(JSON.stringify(plan.map((a) => ({ type: a.type, name: a.person.name, job: a.job, because: a.because })), null, 2));
  process.exit(0);
}

const LABEL = {
  "no-reply": "NO REPLY (24h)  ",
  promote: "BACKUP ACTIVE   ",
  drop: "DROP            ",
  direct: "APPLY DIRECTLY  ",
  read: "READ            ",
};
if (!plan.length) console.log(`referral-sweep ${today}: nothing to do.`);
for (const a of plan) console.log(`${LABEL[a.type]} ${a.person.name.padEnd(26)} ${a.job}\n                 ${a.because}`);

if (apply) {
  const path = join(ROOT, "inbox/referrals.md");
  const lines = readFileSync(path, "utf8").split("\n");
  const setState = (l, state) => l.replace(/state:\s*[a-z-]+[^|]*\|\s*\d{4}-\d{2}-\d{2}/, `state: ${state} | ${today}`);
  let n = 0;
  for (const a of plan) {
    const i = a.person.line;
    if (i == null || !lines[i]?.startsWith("- **")) continue;
    if (a.type === "no-reply") lines[i] = setState(lines[i], "no-reply").trimEnd() + ` **Auto ${today}: no reply 24 hours after ${a.person.date}; the lane moved on.**`;
    else if (a.type === "drop") lines[i] = setState(lines[i], "dropped").trimEnd() + ` **Auto ${today}: ${a.because}.**`;
    else if (a.type === "promote") lines[i] = lines[i].trimEnd() + ` **BACKUP ACTIVE ${today}: ${a.because}. Send now.**`;
    else continue;
    n++;
  }
  writeFileSync(path, lines.join("\n"));
  console.log(`\nreferral-sweep: wrote ${n} change(s) to inbox/referrals.md`);
} else if (plan.some((a) => ["no-reply", "promote", "drop"].includes(a.type))) {
  console.log("\n(dry run: add --apply to write these)");
}
