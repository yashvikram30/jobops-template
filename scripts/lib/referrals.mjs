/**
 * referrals.mjs: the one parser for inbox/referrals.md (the user, 2026-10-29: "keep a referral tab ... where we
 * track persons and referrals"). The board's Referrals tab reads this; do not re-parse the file elsewhere.
 *
 * A person is a line `- **Name** — role @ Company | college | 2nd° | N mutuals | state: ... | date | why`.
 * Under it, `> ` blockquote runs are the drafted messages (the bold line before a run is its label), and the
 * `### heading` above is the job the referral is for. Rows with no `state:` are ignored.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./state.mjs";

const STATES = ["queued", "drafted", "accepted", "invite-sent", "ask-sent", "inmail-sent", "sent", "nudged", "replied", "referred", "no-reply", "closed", "dropped"];
const GROUP = {
  queued: "todo", drafted: "todo", accepted: "todo",
  "invite-sent": "waiting", "ask-sent": "waiting", "inmail-sent": "waiting", sent: "waiting", nudged: "waiting",
  replied: "replied", referred: "replied",
  "no-reply": "closed", closed: "closed", dropped: "closed",
};
export const REF_GROUPS = [
  ["todo", "To send", "Drafted and waiting on you: an invite, a direct message to a 1st-degree connection, or the ask after an accept."],
  ["waiting", "Waiting", "Sent. Silence for 7 days is a no after one nudge."],
  ["replied", "Replied", "A person answered, or a referral was obtained. Read the thread and act."],
  ["closed", "Closed", "Dropped, no reply, or the lead was passed."],
];

const clean = (s) => s.replace(/\*\*/g, "").trim();

export function loadReferrals(file = "inbox/referrals.md") {
  const path = join(ROOT, file);
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8").split("\n");
  const people = [];
  let job = "";
  let cur = null;
  let label = "";
  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li];
    const h = raw.match(/^###\s+(.*)/);
    if (h) { job = clean(h[1]).replace(/\s*\(added [^)]*\)\s*$/i, ""); cur = null; continue; }
    if (/^##\s/.test(raw)) { cur = null; continue; }
    if (/^- \*\*/.test(raw) && /state:/.test(raw)) {
      const parts = raw.slice(2).split(" | ");
      const head = parts[0];
      const name = clean((head.match(/^\*\*(.+?)\*\*/) || [, ""])[1]);
      if (name.startsWith("{")) continue; // the format line at the top of the file
      const after = head.replace(/^\*\*.+?\*\*\s*—?\s*/, "");
      const role = after.split(" @ ")[0].trim();
      const company = clean((after.split(" @ ")[1] || "").replace(/\s*\(.*$/, ""));
      const stateRaw = clean((raw.match(/state:\s*(.*?)(?:\s\|\s|$)/) || [, ""])[1]);
      const key = STATES.find((s) => new RegExp(`^${s}\\b`, "i").test(stateRaw)) || "queued";
      const degree = (raw.match(/(1st|2nd|3rd)°/) || [, ""])[1];
      const mutuals = (raw.match(/(\d+\+?)\s*mutuals/) || [, ""])[1];
      const date = (raw.match(/\|\s*(20\d\d-\d\d-\d\d)\b/) || [, ""])[1];
      const why = clean(parts.slice(parts.findIndex((p) => /^20\d\d-\d\d-\d\d/.test(p.trim())) + 1).join(" | "));
      const url = (raw.match(/https:\/\/www\.linkedin\.com\/in\/[\w%\-./]+/) || [""])[0];
      cur = { name, role, company, job, degree, mutuals, state: key, stateRaw, group: GROUP[key], date, why, url, drafts: [], nudgeDue: /nudge (is )?due/i.test(raw), line: li, raw };
      people.push(cur);
      label = "";
      continue;
    }
    if (!cur) continue;
    if (/^- \*\*/.test(raw)) { cur = null; continue; }
    const q = raw.match(/^>\s?(.*)$/);
    if (q) {
      const last = cur.drafts[cur.drafts.length - 1];
      if (last && last.open) last.text += "\n" + q[1];
      else cur.drafts.push({ label: label || "Message", text: q[1], open: true });
      continue;
    }
    for (const d of cur.drafts) d.open = false;
    const bold = raw.match(/^\*\*(.+?)\*\*/);
    if (bold) label = clean(bold[1]).replace(/:$/, "");
    if (!cur.url) {
      const u = raw.match(/https:\/\/www\.linkedin\.com\/in\/[\w%\-./]+/);
      if (u) cur.url = u[0];
    }
  }
  for (const p of people) for (const d of p.drafts) { d.text = d.text.replace(/\n+$/, "").trim(); delete d.open; }
  // The same person can appear under two jobs or runs: keep the row with the most drafts, then the latest date.
  const best = new Map();
  for (const p of people) {
    const k = p.name.toLowerCase();
    const o = best.get(k);
    if (!o || p.drafts.length > o.drafts.length || (p.drafts.length === o.drafts.length && p.date > o.date)) best.set(k, p);
  }
  return people.filter((p) => best.get(p.name.toLowerCase()) === p);
}

export const referralCounts = (people = loadReferrals()) => {
  const c = { todo: 0, waiting: 0, replied: 0, closed: 0 };
  for (const p of people) c[p.group]++;
  return c;
};

/** The day after a YYYY-MM-DD date. Referral dates are dates, not times, so "24 hours" is the next calendar day. */
export const nextDay = (d) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };

const WAITING = new Set(["invite-sent", "ask-sent", "inmail-sent", "sent", "nudged"]);

/**
 * The referral sweep (the user, 2026-11-04). Pure: given the people from loadReferrals() and today's date, returns what to do.
 * It never reads or writes a file and never looks at LinkedIn; scripts/referral-sweep.mjs applies the plan and the
 * /jobsearch session refreshes the states from LinkedIn first.
 *
 * Per job (the `###` heading):
 *  - A person in state `referred`, or a line tagged `[job-closed]` (someone said the route is shut for the whole job, for
 *    example "it has to be done before the application"), ends the lane: every other open person becomes `dropped`.
 *  - Otherwise a person who has been waiting 24 hours or more (sent date + 1 day <= today) with no reply becomes `no-reply`,
 *    and the next queued or drafted person (the backup) is activated: its note says BACKUP ACTIVE and it is due to send now.
 *  - If nobody is left to try, the job is "direct": apply directly.
 * Actions: { type: "no-reply" | "promote" | "drop" | "direct" | "read", person, job, because }.
 */
export function sweepReferrals(people, today) {
  const actions = [];
  const jobs = new Map();
  for (const p of people) { const k = p.job || "(no job)"; if (!jobs.has(k)) jobs.set(k, []); jobs.get(k).push(p); }
  for (const [job, members] of jobs) {
    const closedBy = members.find((p) => /\[job-closed\]/i.test(p.raw || ""));
    const referred = members.find((p) => p.state === "referred");
    const ender = referred || closedBy;
    if (ender) {
      for (const m of members) {
        if (m === ender || ["no-reply", "closed", "dropped", "referred"].includes(m.state)) continue;
        actions.push({ type: "drop", person: m, job, because: referred ? `referral obtained through ${ender.name}` : `${ender.name} closed the route for this job` });
      }
      continue;
    }
    const failed = members.filter((p) => WAITING.has(p.state) && p.date && today >= nextDay(p.date));
    for (const m of failed) actions.push({ type: "no-reply", person: m, job, because: `no reply 24 hours after ${m.date}` });
    for (const m of members) if (m.state === "replied" || m.state === "accepted") actions.push({ type: "read", person: m, job, because: m.state === "accepted" ? "accepted: the ask is due" : "replied: read it" });
    if (!failed.length) continue;
    const live = members.some((p) => (WAITING.has(p.state) && !failed.includes(p)) || p.state === "replied" || p.state === "accepted");
    if (live) continue;
    const backup = members.find((p) => (p.state === "queued" || p.state === "drafted") && !/backup active/i.test(p.raw || ""));
    if (backup) actions.push({ type: "promote", person: backup, job, because: `${failed.map((f) => f.name).join(", ")} did not reply in 24 hours` });
    else if (!members.some((p) => /backup active/i.test(p.raw || ""))) actions.push({ type: "direct", person: failed[0], job, because: "no backup left: apply directly" });
  }
  return actions;
}
