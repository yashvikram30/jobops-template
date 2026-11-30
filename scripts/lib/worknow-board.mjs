/**
 * worknow-board.mjs: the Work now page for the Next.js board. One list of what needs hands today, across every tab:
 * a referral ask is out so apply directly, a deadline is today or inside 48 hours, a follow-up is due, someone replied,
 * a draft is going stale. Pure: it takes plain facts about drafts, leads, follow-ups and the referral sweep's plan and
 * returns ranked rows. It never reads or writes a file and never sends anything.
 *
 *   Do now (tier 1): apply directly because an ask is out, the apply-by day has come (or went within 2 days), a posting closes within
 *                    48 hours, a follow-up is due, a backup to send to, a reply or an accept to read.
 *   Soon   (tier 2): apply by tomorrow, a draft going stale (posting live 5+ days or drafted 3+ days ago), a fresh draft
 *                    whose referral ask is not out, a folder Claude has not finished, a referral the sweep will close, a nudge.
 */
const plural = (n, w) => `${n} ${n === 1 ? w : w === "person" ? "people" : `${w}s`}`;
const names = (a) => (a.length <= 1 ? a.join("") : a.length === 2 ? a.join(" and ") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

import { pickMessage } from "./referral-match.mjs";

/**
 * @param {object} i
 * @param {string} i.today
 * @param {{id,company,grade,daysLeft:number|null,draftedDays:number|null,postedDays:number|null,closes:string|null,askSent:boolean,askNames:string[],toContact:number,prepared:boolean,proceeding:boolean}[]} i.drafts
 * @param {{id,company,grade,tab:string,daysLeft:number|null,postedDays:number|null,closes:string|null}[]} i.leads
 * @param {{id,company,grade,days:number,second:boolean}[]} i.followups
 * @param {{type:string, person:object, job:string, because:string}[]} i.plan   from sweepReferrals
 * @param {object[]} [i.people]   loadReferrals() rows, for nudges
 */
export function buildWorkNowRows({ today, drafts = [], leads = [], followups = [], plan = [], people = [] }) {
  const rows = new Map();
  const add = (key, base, tier, kind, text, rank) => {
    let r = rows.get(key);
    if (!r) { r = { ...base, tier, rank, reasons: [] }; rows.set(key, r); }
    r.reasons.push({ tier, kind, text });
    if (tier < r.tier) r.tier = tier;
    if (rank < r.rank) r.rank = rank;
  };
  const closesIn = (c) => (c ? dayDiff(c, today) : null);

  for (const d of drafts) {
    const base = { id: d.id, who: d.company, grade: d.grade, tab: "drafts", cardId: d.id, daysLeft: d.daysLeft };
    const k = d.id;
    if (d.askSent) add(k, base, 1, "apply now", `A referral ask is out to ${names(d.askNames)}. Apply directly now; the 24 hours only decide who stays on the list.`, 0);
    if (d.daysLeft !== null && d.daysLeft <= 0) add(k, base, 1, "apply by", `${d.daysLeft < 0 ? `${plural(-d.daysLeft, "day")} past` : "Due today"}: apply by the date, or pass.`, 0);
    else if (d.daysLeft === 1) add(k, base, 2, "apply by", "Apply by tomorrow, or pass.", 2);
    const cl = closesIn(d.closes);
    if (cl !== null && cl <= 2 && cl >= 0) add(k, base, 1, "closing", cl === 0 ? `The posting closes today (${d.closes}).` : `The posting closes in ${plural(cl, "day")} (${d.closes}).`, 1);
    if ((d.postedDays ?? 0) >= 5 || (d.draftedDays ?? 0) >= 3) {
      add(k, base, 2, "going stale", `${d.postedDays != null && d.postedDays >= 5 ? `The posting has been live ${plural(d.postedDays, "day")}. ` : ""}${d.draftedDays != null && d.draftedDays >= 3 ? `Drafted ${plural(d.draftedDays, "day")} ago. ` : ""}Send it, or pass.`.trim(), 3);
    }
    if (!d.askSent && d.toContact > 0 && (d.postedDays ?? 99) <= 4) add(k, base, 2, "send ask", `Ask ${plural(d.toContact, "person")} for a referral before you apply.`, 4);
    if (!d.prepared) add(k, base, 2, "waiting on Claude", "The folder is not finished. Claude may still be working on it.", 5);
  }

  // A lead that already has a draft is the draft's business; C-grade and below is filler and never urgent.
  const norm = (c) => String(c || "").toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, "");
  const drafted = new Set(drafts.map((d) => norm(d.company)));
  for (const l of leads) {
    if (l.tab === "lower" || drafted.has(norm(l.company))) continue;
    const base = { id: l.id, who: l.company, grade: l.grade, tab: l.tab, cardId: l.id, daysLeft: l.daysLeft };
    // Apply by today or up to two days ago is a decision for today. Older than that the window is gone: decide when you can.
    if (l.daysLeft !== null && l.daysLeft <= 0 && l.daysLeft >= -2) add(l.id, base, 1, "decide", `${l.daysLeft < 0 ? `${plural(-l.daysLeft, "day")} past` : "Due today"}: apply-by day. Work it, or pass.`, 0);
    else if (l.daysLeft !== null && l.daysLeft < -2) add(l.id, base, 2, "decide", `The apply-by day was ${plural(-l.daysLeft, "day")} ago. Work it now or pass.`, 3);
    else if (l.daysLeft === 1) add(l.id, base, 2, "decide", "Apply by tomorrow. Work it now or pass.", 2);
    const cl = closesIn(l.closes);
    if (cl !== null && cl >= 0 && cl <= 2) add(l.id, base, 1, "closing", cl === 0 ? `The posting closes today (${l.closes}).` : `The posting closes in ${plural(cl, "day")} (${l.closes}).`, 1);
  }

  for (const f of followups) {
    const base = { id: f.id, who: f.company, grade: f.grade, tab: "followups", cardId: f.id, daysLeft: null };
    add(f.id, base, 1, "follow-up", f.second
      ? `Two touches are out and ${plural(f.days, "day")} have passed. Check the live thread, then mark ghosted. Do not send a third message.`
      : f.days > 0 ? `A follow-up is ${plural(f.days, "day")} overdue.` : "A follow-up is due today.", 2);
  }

  const refRows = [];
  const seen = new Set();
  const person = (p, tier, kind, text, rank) => {
    seen.add(p.name);
    const message = pickMessage(p);
    refRows.push({ id: `ref-${p.name}`, who: p.name, grade: "", tab: "referrals", sub: `${p.role || ""}${p.company ? ` at ${p.company}` : ""}`.trim(), job: p.job || "", url: p.url || "", tier, rank, daysLeft: null, reasons: [{ tier, kind, text }], ...(message ? { message } : {}) });
  };
  for (const a of plan) {
    if (a.type === "promote") person(a.person, 1, "backup", `${a.because}. Send to ${a.person.name} now.`, 1);
    else if (a.type === "read") person(a.person, 1, a.person.state === "accepted" ? "accepted" : "replied", a.person.state === "accepted" ? "They accepted. Send the ask now." : "They replied. Read the thread and act on it.", 0);
    else if (a.type === "no-reply") person(a.person, 2, "no reply", `No reply ${a.because.replace(/^no reply /, "")}. Run the sweep to close it and move on.`, 6);
    else if (a.type === "drop") person(a.person, 2, "drop", `${a.because}. The sweep will drop this one.`, 7);
  }
  // Ask now: a drafted invite or ask is ready and nothing is sent yet. 1st-degree first, then the job's order in the file.
  for (const p of people) {
    if (seen.has(p.name) || !["queued", "drafted", "accepted"].includes(p.state) || /job-closed/i.test(p.raw || "") || /no posted job/i.test(p.job || "")) continue;
    if (!pickMessage(p)) continue;
    person(p, 1, "ask now", p.state === "accepted" ? "They accepted. Send the ask now." : "Send the invite now. The message is ready to copy.", 3);
  }
  for (const p of people) if (p.nudgeDue && !seen.has(p.name)) person(p, 2, "nudge", "A nudge is due.", 5);

  const all = [...rows.values(), ...refRows];
  all.sort((a, b) => a.tier - b.tier || a.rank - b.rank
    || ((a.daysLeft ?? 999) - (b.daysLeft ?? 999))
    || String(a.who).localeCompare(String(b.who)));
  return { rows: all, counts: { now: all.filter((r) => r.tier === 1).length, soon: all.filter((r) => r.tier === 2).length } };
}
