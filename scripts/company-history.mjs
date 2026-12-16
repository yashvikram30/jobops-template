#!/usr/bin/env node
/**
 * company-history.mjs — every time a company came up and what we did, in date order.
 *
 *   node scripts/company-history.mjs show <company>       # the full timeline, merged from every store
 *   node scripts/company-history.mjs log <company> <action> "<detail>" ["<job>"]   # append one touch
 *   node scripts/company-history.mjs list                  # companies by number of touches
 *
 * Versioning method (the user, 2026-12-02): nothing here is overwritten. Two layers:
 *   1. DERIVED, always true: the timeline is built on the fly from the stores that already
 *      record a moment (leads.md "found" and box, tracker rows, referral people and their
 *      states, the transitions journal, the playbook events). Nothing is copied, so it cannot drift.
 *   2. APPENDED, for what no store holds: `log` adds one line to profile/company-history.jsonl
 *      (id, timestamp, company, job, action, detail). The file is append-only; a correction is a new
 *      line, never an edit. `company-playbook.mjs add-event` already keeps its own dated, push-only list, which `show` reads,
 *      so it is not copied here.
 * Git keeps every version of the ledger and of the playbook JSON besides.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LEDGER = path.join(root, "profile/company-history.jsonl");
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const day = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const read = (p) => (fs.existsSync(path.join(root, p)) ? fs.readFileSync(path.join(root, p), "utf8") : "");
const matches = (q, name) => norm(name).includes(norm(q));

/** Append one touch to the ledger. Never rewrites the file. */
export function logTouch({ company, action, detail, job = "", source = "history", at = new Date() }) {
  const row = { id: Math.random().toString(16).slice(2, 10), at: at.toISOString(), day: day(), company, job, action, detail, source };
  fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
  fs.appendFileSync(LEDGER, JSON.stringify(row) + "\n");
  return row;
}

/** Every touch for one company, oldest first. */
export function timeline(q) {
  const out = [];
  const add = (date, kind, text, job = "") => out.push({ date: date || "unknown", kind, text, job });

  // leads.md: when a posting was found and what became of it
  for (const l of read("inbox/leads.md").split("\n")) {
    const m = l.match(/^- \[(.)\] \*\*(.+?)\*\*\s*[—-]\s*(.*)$/);
    if (!m || !matches(q, m[2])) continue;
    const found = (l.match(/found (\d{4}-\d{2}-\d{2})/) || [])[1];
    const posted = (l.match(/posted (\d{4}-\d{2}-\d{2})/) || [])[1];
    const grade = (l.match(/\| (A|B|C|D|F) \|/) || [])[1];
    add(found || posted, "found", `lead found, grade ${grade || "?"}${posted ? ", posted " + posted : ""}, box [${m[1]}]`, m[2]);
  }
  // tracker rows
  for (const l of read("applications/tracker.md").split("\n")) {
    const c = l.split("|").map((x) => x.trim());
    if (c.length < 10 || !/^\d{4}-\d{2}-\d{2}$/.test(c[1]) || !matches(q, c[2])) continue;
    add(c[1], "tracker", `${c[8]}; channel: ${c[5].slice(0, 120)}`, c[2] + " | " + c[3].slice(0, 70));
  }
  // referral people
  let job = "";
  for (const l of read("inbox/referrals.md").split("\n")) {
    if (l.startsWith("### ")) { job = l.slice(4); continue; }
    const p = l.match(/^- \*\*(.+?)\*\* — (.*?) \|.*?state: ([a-z-]+).*?\| (\d{4}-\d{2}-\d{2}) \|/);
    if (p && matches(q, job + " " + p[2])) add(p[4], "referral", `${p[1]} (${p[2].slice(0, 60)}): ${p[3]}`, job.split(" — ")[0]);
  }
  // transitions journal (every state move, with its undo id)
  for (const l of read("inbox/.transitions.jsonl").split("\n")) {
    if (!l.trim()) continue;
    try {
      const j = JSON.parse(l);
      if (matches(q, j.company || "")) add(j.day, "move", `${j.source || ""} -> ${j.to}${j.undone ? " (undone)" : ""} [${j.id}]`, j.company);
    } catch { /* skip a torn line */ }
  }
  // playbook events
  try {
    const pb = JSON.parse(read("profile/company-playbook.json") || "{}");
    for (const c of pb.companies || []) {
      if (!matches(q, c.name)) continue;
      for (const e of c.events || []) add(e.date, "event", e.what, e.job || "");
    }
  } catch { /* no playbook */ }
  // appended ledger
  for (const l of read("profile/company-history.jsonl").split("\n")) {
    if (!l.trim()) continue;
    try {
      const j = JSON.parse(l);
      if (matches(q, j.company)) add(j.day, j.action, j.detail, j.job);
    } catch { /* skip */ }
  }
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

const [cmd, a, b, c, d] = process.argv.slice(2);
if (import.meta.url === `file://${process.argv[1]}`) {
  if (cmd === "show" && a) {
    const t = timeline(a);
    if (!t.length) { console.log(`No history for "${a}".`); process.exit(0); }
    console.log(`# ${a}: ${t.length} touches`);
    for (const e of t) console.log(`${e.date}  ${e.kind.padEnd(8)} ${e.job ? "[" + e.job.slice(0, 60) + "] " : ""}${e.text}`);
  } else if (cmd === "log" && a && b && c) {
    const r = logTouch({ company: a, action: b, detail: c, job: d || "" });
    console.log(`logged ${r.id}: ${a} / ${b}`);
  } else if (cmd === "list") {
    const names = new Set();
    for (const l of read("applications/tracker.md").split("\n")) {
      const x = l.split("|").map((s) => s.trim());
      if (x.length > 10 && /^\d{4}-/.test(x[1])) names.add(x[2].replace(/\s*\(.*$/, ""));
    }
    const rows = [...names].map((n) => [n, timeline(n).length]).sort((p, q) => q[1] - p[1]);
    for (const [n, k] of rows.slice(0, 40)) console.log(String(k).padStart(3), n);
  } else {
    console.error('Usage: show <company> | log <company> <action> "<detail>" ["<job>"] | list');
    process.exit(1);
  }
}
