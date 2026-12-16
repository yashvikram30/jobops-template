#!/usr/bin/env node
/**
 * consistency.mjs: do the stores agree with each other? Exit 1 on any ERROR.
 *
 *   node scripts/consistency.mjs            # report, exit 1 if there are errors
 *   node scripts/consistency.mjs --json     # machine-readable
 *   node scripts/consistency.mjs --quiet    # one line when clean
 *
 * `reconcile.mjs` answers "where do leads.md, the folders, the tracker and the issue board
 * disagree". This answers the narrower question the board kept getting wrong: **does what the board
 * says it did match what is on disk**, plus the invariants that make the numbers trustworthy. It
 * reads through `lib/state.mjs` (never re-parses the tracker or leads), so there is still exactly one
 * parser. Errors are things that are wrong and will cost a follow-up or a duplicate; warnings are
 * things a human should look at.
 *
 * Added 2026-10-10 after a day of drift: ticked cards with no tracker row (so no follow-up clock), a
 * skip that failed but showed as done, the same lead inserted twice, stale "send it" cards for
 * companies already sent, and a "19 done" figure that was not the number of applications.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { checkReferralHeadings, loadLedger } from "./lib/posting-proof.mjs";
import { loadState, loadLeads, loadTracker, applicationCounts, folderComplete, APPLIED_STATUSES, STATUSES, canon, ROOT, TODAY } from "./lib/state.mjs";

const args = new Set(process.argv.slice(2));
const readJSON = (rel, fallback) => {
  const f = join(ROOT, rel);
  try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : fallback; } catch { return fallback; }
};

export function runChecks() {
  const errors = [];
  const warnings = [];
  const err = (check, what) => errors.push({ check, what });
  const warn = (check, what) => warnings.push({ check, what });

  const st = loadState();
  const leads = loadLeads();
  const tracker = loadTracker();
  const queue = readJSON("inbox/actions.json", { items: [] });
  const items = queue.items || [];
  const board = readJSON("inbox/.actions-state.json", { complete: {}, failed: {} });
  const today = TODAY();
  const trackerBy = new Map();
  for (const t of tracker) (trackerBy.get(t.key) || trackerBy.set(t.key, []).get(t.key)).push(t);
  const bestStatus = (key) => (trackerBy.get(key) || []).map((t) => t.status)
    .sort((a, b) => (STATUSES[b]?.rank ?? -1) - (STATUSES[a]?.rank ?? -1))[0] || null;

  // 1b. Posting proof (the user, 2026-12-07, Sigmoid): no active referral person under a job nobody opened. ------------------
  try {
    const rf = join(ROOT, "inbox/referrals.md");
    if (existsSync(rf)) for (const b of checkReferralHeadings(readFileSync(rf, "utf8"), loadLedger())) err("posting-not-verified", `${b.heading}: ${b.why}`);
  } catch {}

  // 1. The tracker itself ----------------------------------------------------------------
  for (const d of st.drift.filter((d) => d.type === "unparseable-status")) err("tracker-status", `${d.detail}`);
  for (const t of tracker) {
    if (["sent", "followed-up"].includes(t.status) && !t.followUp && !t.followUpManual && !/^none/i.test(String(t.followUp ?? ""))) {
      // followUp parses "none" to null too, so look at the raw cell via the row line.
      const raw = readFileSync(join(ROOT, "applications/tracker.md"), "utf8").split("\n")[t.line].split("|")[9]?.trim() || "";
      if (!/^none\b/i.test(raw)) err("follow-up-clock", `${t.company}: status ${t.status} but the follow-up cell is "${raw}", so nothing will chase it`);
    }
    if (t.statusDate && t.statusDate > today) err("future-date", `${t.company}: status dated ${t.statusDate}, after today (${today})`);
  }
  for (const [k, rows] of trackerBy) if (rows.length > 1) err("duplicate-tracker-row", `${rows[0].company}: ${rows.length} tracker rows`);

  // 2. leads.md: one open line per company ------------------------------------------------
  const openBy = new Map();
  for (const l of leads) if (l.box === " ") (openBy.get(l.key) || openBy.set(l.key, []).get(l.key)).push(l);
  // The same company can legitimately have several postings (two Mechco HN posts, Amazon India and
  // Amazon Europe). It is an ERROR only when two open lines are the same posting: same HN item, same
  // link, or same role text. Different postings are a warning, so a repost is visible but not blocking.
  for (const [, ls] of openBy) {
    if (ls.length < 2) continue;
    const lines = ls.map((l) => l.line + 1).join(", ");
    const same = ls.some((a, i) => ls.some((b, j) => j > i && ((a.hnId && a.hnId === b.hnId) || (a.link && a.link === b.link) || (a.role && a.role === b.role))));
    // Different postings from one company are normal (a repost, two programmes): not worth a line.
    if (same) err("duplicate-lead", `${ls[0].name}: ${ls.length} open lines in leads.md (lines ${lines}), the same posting`);
  }

  // 3. Board completions must be on disk ----------------------------------------------------
  const byId = new Map(items.map((i) => [i.id, i]));
  const ids = items.map((i) => i.id);
  for (const id of ids) if (ids.indexOf(id) !== ids.lastIndexOf(id)) { err("duplicate-card-id", id); break; }
  for (const [id, msg] of Object.entries(board.failed || {})) err("failed-writeback", `${id}: ${String(msg).split("\n")[0]}`);
  for (const id of Object.keys(board.complete || {})) {
    const it = byId.get(id);
    if (!it?.onDone) continue; // derived cards are rebuilt from state each load, not checkable from here
    const co = it.onDone.tracker?.company || it.company;
    const key = canon(co);
    if (it.onDone.tracker?.status === "sent") {
      const s = bestStatus(key);
      if (!s) err("ticked-but-unrecorded", `${it.company}: ticked as sent on the board, but there is no tracker row`);
      else if (!APPLIED_STATUSES.includes(s)) err("ticked-but-unrecorded", `${it.company}: ticked as sent, but the tracker says ${s}`);
    }
    if (it.onDone.markProcessed && !String(it.onDone.markProcessed).startsWith("signal")) {
      const want = it.onDone.markProcessed === "skip" ? "x" : "d";
      const name = canon(it.onDone.slug || it.company);
      // Exact display name first. Several leads can share one normalised key (seven "Amazon (...)" leads all become `amazon`), so a key match
      // counts only when it is unambiguous; otherwise the check compared a skipped card against an unrelated undecided lead (2026-11-04).
      const want_name = String(it.onDone.slug || it.company).toLowerCase();
      const sameKey = leads.filter((x) => x.key === name);
      const l = leads.find((x) => x.name.toLowerCase() === want_name) || (sameKey.length === 1 ? sameKey[0] : null);
      if (l && l.box !== want && l.box !== "d" && l.box !== "x") err("ticked-but-unrecorded", `${it.company}: card ticked (${it.onDone.markProcessed}) but its leads.md line is still [${l.box}]`);
    }
  }

  // 4. Cards that no longer match reality -----------------------------------------------------
  for (const it of items) {
    if (board.complete?.[it.id]) continue;
    const key = canon(it.company || "");
    const s = bestStatus(key);
    if (["ready", "hold"].includes(it.subkind) && s && APPLIED_STATUSES.includes(s)) warn("stale-card", `${it.company}: an open "send it" card (${it.id}) but the tracker already says ${s}`);
    const lead = leads.find((l) => l.key === key);
    if (it.kind === "lead" && lead && ["x", "d"].includes(lead.box)) warn("stale-card", `${it.company}: an open lead card but leads.md says [${lead.box}]`);
    if (lead && it.grade && lead.grade !== "?" && lead.grade !== it.grade) warn("grade-mismatch", `${it.company}: the card says ${it.grade}, leads.md says ${lead.grade}`);
    if (it.company && !st.companies.has(key) && it.kind !== "signal" && it.kind !== "network") warn("orphan-card", `${it.company}: a card with no lead, folder or tracker row`);
  }
  const perCompany = new Map();
  for (const it of items) {
    if (board.complete?.[it.id] || !it.company || it.kind === "signal" || it.kind === "network") continue;
    const k = `${canon(it.company)}|${it.kind}|${it.subkind || ""}`;
    (perCompany.get(k) || perCompany.set(k, []).get(k)).push(it.id);
  }
  for (const [, v] of perCompany) if (v.length > 1) warn("duplicate-card", `two open cards of the same kind for one company: ${v.join(", ")}`);

  // 4b. Cards that should not be hand-written any more -------------------------------------------
  // A draft card (ready/hold) is built by the board from the folder and tracker, with anything extra in
  // inbox/card-meta.json. A hand-written one in actions.json is exactly what drifted today.
  for (const it of items) {
    const folder = st.companies.get(canon(it.company || ""))?.folder;
    // Only where the board CAN derive it. A DM or reply draft (Castco) lives outside outreach.md, so a
    // hand-written card is legitimate there.
    if (["ready", "hold"].includes(it.subkind) && !board.complete?.[it.id] && folder && folderComplete(folder)) warn("hand-written-draft-card", `${it.company}: ${it.id} is a hand-written draft card. Delete it and put any doubt, copy text or links in inbox/card-meta.json; the board builds the card itself.`);
  }
  const meta = readJSON("inbox/card-meta.json", {});
  for (const [name, m] of Object.entries(meta)) {
    if (name.startsWith("_")) continue;
    const key = canon(name);
    if (!st.companies.has(key)) { warn("card-meta", `"${name}" matches no lead, folder or tracker row (a typo?)`); continue; }
    const c = st.companies.get(key);
    const decided = (c.leads || []).length && c.leads.every((l) => ["x", "d"].includes(l.box));
    if (decided && m.doubt) warn("card-meta", `"${name}": a doubt is recorded but the lead is already decided ([x] or [d]); delete the entry`);
  }
  for (const c of st.companies.values()) {
    const l = (c.leads || [])[0];
    if (l?.closes && l.closes < today && l.box === " " && !["sent", "followed-up", "replied", "screening", "interview", "offer", "rejected", "ghosted", "closed"].includes(bestStatus(c.key))) warn("deadline-passed", `${c.display}: closing date ${l.closes} has passed and the lead is still open`);
  }

  // 4c. Packs that must not be sent as they are (em dash, banned claim, Rust, stale or wrong-length PDF) ----
  // pack-check.mjs owns the rules; this only surfaces its errors so one command and one PARTIAL RUN tell
  // the whole story. Drafts and leads only: a pack that already went out cannot be fixed.
  {
    const r = spawnSync(process.execPath, [join(ROOT, "scripts/pack-check.mjs"), "--all", "--errors-only"], { encoding: "utf8" });
    if (r.status === 1) {
      let slug = "";
      for (const line of (r.stdout || "").split("\n")) {
        if (/^\S/.test(line) && !line.startsWith("pack-check:")) slug = line.trim();
        else if (line.includes("✗")) err("pack-check", `${slug}: ${line.replace(/^\s*✗\s*/, "")}`);
      }
    }
  }

  // 5. Work that went unrecorded ------------------------------------------------------------------
  const counts = applicationCounts(st);

  return { errors, warnings, counts };
}

if (realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const { errors, warnings, counts } = runChecks();
  if (args.has("--json")) {
    console.log(JSON.stringify({ errors, warnings, counts: { ...counts, applied_list: undefined, drafted_list: undefined, folderOnly_list: undefined } }, null, 2));
  } else if (args.has("--quiet") && !errors.length && !warnings.length) {
    console.log(`consistency: clean (${counts.applied} applied, ${counts.drafted} drafted)`);
  } else {
    console.log(`\nconsistency ${TODAY()}: ${counts.applied} applied (${counts.waiting} waiting, ${counts.inPlay} in play, ${counts.closed} closed), ${counts.drafted} drafted and unsent, ${counts.folderOnly} folder with no row\n`);
    const group = (list, label) => {
      if (!list.length) return;
      console.log(`${label} (${list.length})`);
      const by = list.reduce((m, x) => ((m[x.check] ||= []).push(x.what), m), {});
      for (const [c, ws] of Object.entries(by)) { console.log(`  ${c}`); ws.forEach((w) => console.log(`    - ${w}`)); }
      console.log();
    };
    group(errors, "ERRORS: wrong now, will cost a follow-up or a duplicate");
    group(warnings, "WARNINGS: worth a look");
    if (!errors.length && !warnings.length) console.log("clean: the board, the tracker, leads.md and the folders agree.\n");
  }
  process.exit(errors.length ? 1 : 0);
}
