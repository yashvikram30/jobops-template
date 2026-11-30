/**
 * worknow.mjs: the Work now page (the user, 2026-11-04). One list of what needs hands today, across every tab of the board:
 * referral windows that have passed, backups to send to, replies to read, postings about to close, drafts going stale,
 * follow-ups due and cards with a doubt. It only reads (the board's cards and inbox/referrals.md through the referral
 * sweep plan); nothing here sends or writes.
 *
 *   Do now (tier 1): the 24-hour referral window has passed (apply directly), a backup to send to, a reply or an accept
 *                    to act on, a deadline inside 48 hours, a follow-up due.
 *   Soon   (tier 2): a draft going stale (posting live 5+ days, or drafted 3+ days ago), a fresh posting whose referral
 *                    ask is not sent yet, a card with a doubt to check, a nudge due.
 */
import { sweepReferrals } from "./referrals.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const HOURS = 3600 * 1000;

export function buildWorkNow(items, people, today, now = Date.now()) {
  const rows = [];
  const byItem = new Map();
  const push = (item, tier, kind, text, rank = 5) => {
    const k = item.id;
    let r = byItem.get(k);
    if (!r) {
      r = { id: k, who: item.company || item.title, grade: item.grade || "", section: item.section, posted: item.posted || null, postedDays: item.postedDays ?? null,
            links: [], reasons: [], tier, rank, deadline: item.deadline || null };
      for (const b of item.buttons || []) if (b.action === "open" && /^https?:\/\//.test(b.target || "") && r.links.length < 2) r.links.push({ label: b.label, href: b.target });
      byItem.set(k, r); rows.push(r);
    }
    r.reasons.push({ tier, kind, text });
    if (tier < r.tier) r.tier = tier;
    if (rank < r.rank) r.rank = rank;
  };

  for (const i of items) {
    if (i.section === "waiting" && i.lane?.kind === "due") push(i, 1, "apply now", i.lane.text, 0);
    if (i.deadline && !isNaN(new Date(i.deadline))) {
      const ms = new Date(i.deadline) - now;
      if (ms < 0 && ms > -24 * HOURS) push(i, 1, "closed", `The posting's closing time has just passed (${i.deadline.slice(0, 10)}). Check whether it is still open.`, 1);
      else if (ms >= 0 && ms <= 48 * HOURS) push(i, 1, "closing", `Closes in ${ms < HOURS ? "under an hour" : `${Math.round(ms / HOURS)} hours`} (${i.deadline.slice(0, 10)}).`, 1);
    }
    if (i.applyLeft != null && (i.section === "waiting" || i.section === "fresh") && !(i.lane?.kind === "due" && i.applyLeft <= 0)) {
      const what = i.section === "fresh" ? "Not worked yet: press Work it, or pass." : "Apply, or pass on it.";
      if (i.applyLeft <= 0) push(i, 1, "apply by", `${i.applyLeft < 0 ? `${-i.applyLeft} day${i.applyLeft === -1 ? "" : "s"} past` : "Due today"}: apply by ${i.applyBy} (3 days from the posting or 2 from finding it). ${what}`, 0);
      else if (i.applyLeft === 1) push(i, 2, "apply by", `Apply by tomorrow (${i.applyBy}). ${what}`, 2);
    }
    if (i.section === "followups") push(i, 1, "follow-up", i.sub || "A follow-up is due.", 2);
    if (i.section === "waiting") {
      const stale = (i.postedDays ?? 0) >= 5 || (i.waitDays ?? 0) >= 3;
      if (stale && i.lane?.kind !== "due") push(i, 2, "going stale", `${i.postedDays != null ? `The posting has been live ${i.postedDays} days. ` : ""}${i.waitDays != null && i.waitDays >= 3 ? `Drafted ${i.waitDays} days ago. ` : ""}${i.lane?.kind === "wait" || i.lane?.kind === "send" ? i.lane.text : "Apply, or pass on it."}`, 3);
      if (i.lane?.kind === "send" && (i.postedDays ?? 99) <= 4) push(i, 2, "send ask", i.lane.text, 4);
    }
    if (i.section === "review" && i.doubt) push(i, 2, "check", i.doubt, 4);
  }

  // Referral rows: the sweep's plan, plus replies and nudges that are due.
  const plan = sweepReferrals(people, today);
  const refRows = [];
  const prow = (p, tier, kind, text, rank) => refRows.push({ id: `ref-${p.name}`, who: p.name, sub: `${p.role || ""}${p.company ? " @ " + p.company : ""}`, job: p.job, tier, rank, kind, text, url: p.url || null, section: "referrals" });
  for (const a of plan) {
    if (a.type === "promote") prow(a.person, 1, "backup", `${a.because}. Send to ${a.person.name} now (the backup).`, 1);
    else if (a.type === "read") prow(a.person, 1, a.person.state === "accepted" ? "accepted" : "replied", a.because === "replied: read it" ? "They replied. Read the thread and act on it." : "They accepted. Send the ask now.", 0);
    else if (a.type === "no-reply") prow(a.person, 2, "no reply", `No reply ${a.because.replace(/^no reply /, "")}. Run the sweep to close it and move on.`, 6);
    else if (a.type === "drop") prow(a.person, 2, "drop", `${a.because}. The sweep will drop this one.`, 7);
  }
  for (const p of people) if (p.nudgeDue && !refRows.some((r) => r.who === p.name)) prow(p, 2, "nudge", "A nudge is due.", 5);

  const all = [...rows, ...refRows];
  all.sort((a, b) => a.tier - b.tier || a.rank - b.rank
    || (a.deadline && b.deadline ? new Date(a.deadline) - new Date(b.deadline) : a.deadline ? -1 : b.deadline ? 1 : 0)
    || (a.postedDays ?? 9999) - (b.postedDays ?? 9999) || String(a.who).localeCompare(String(b.who)));
  return { rows: all, counts: { now: all.filter((r) => r.tier === 1).length, soon: all.filter((r) => r.tier === 2).length } };
}

const chipClass = (d) => (d <= 1 ? "fresh" : d <= 4 ? "mid" : "old");

export function renderWorkNow(data, today) {
  const sec = (tier, title, hint) => {
    const rs = data.rows.filter((r) => r.tier === tier);
    return `<section><h2>${esc(title)} <span class="n">${rs.length}</span></h2><p class="hint">${esc(hint)}</p>${rs.length ? rs.map((r) => {
      const reasons = r.reasons || [{ kind: r.kind, text: r.text }];
      return `<article class="row ${tier === 1 ? "t1" : "t2"}">
  <div class="head"><h3>${esc(r.who)}</h3>${r.grade ? `<span class="chip g${esc(String(r.grade)[0])}">${esc(r.grade)}</span>` : ""}${r.postedDays != null ? `<span class="chip live ${chipClass(r.postedDays)}" title="Posted ${esc(r.posted)}">${r.postedDays === 0 ? "live today" : `live ${r.postedDays}d`}</span>` : ""}${r.sub ? `<span class="sub">${esc(r.sub)}</span>` : ""}</div>
  ${r.job ? `<p class="job">${esc(r.job)}</p>` : ""}
  <ul>${reasons.map((x) => `<li><b class="k ${esc(String(x.kind).replace(/\s+/g, "-"))}">${esc(x.kind)}</b> ${esc(x.text)}</li>`).join("")}</ul>
  <div class="acts"><a class="btn" href="/#${esc(r.section)}">Open in the board</a>${(r.links || []).map((l) => `<a class="btn" href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join("")}${r.url ? `<a class="btn" href="${esc(r.url)}" target="_blank" rel="noopener">LinkedIn profile</a>` : ""}</div>
</article>`;
    }).join("") : `<p class="empty">Nothing here.</p>`}</section>`;
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light">
<meta http-equiv="refresh" content="120"><title>JobOps Work now</title>
<style>
:root{--bg:#fafaf7;--fg:#16181d;--mute:#5b6170;--faint:#8a8f9c;--line:#e3e1da;--card:#fff;--ok:#0b8f63;--c:#b9770e;--d:#c23a55;--a:#6d4be0;--inv:#16181d;--oninv:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0e1116;--fg:#e8eaf0;--mute:#a1a7b5;--faint:#6f7686;--line:#262b35;--card:#161a22;--ok:#34d399;--c:#fbbf24;--d:#fb7185;--a:#a78bfa;--inv:#e8eaf0;--oninv:#0e1116}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:860px;margin:0 auto;padding:24px 16px 64px}
header{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;margin-bottom:6px}h1{font-size:24px;margin:0}header a{color:var(--mute);font-size:13px}
.stamp{color:var(--mute);font-size:13px;margin:0 0 22px}h2{font-size:17px;margin:30px 0 2px}.n{font-size:12px;border:1px solid var(--line);border-radius:99px;padding:1px 9px;color:var(--mute);margin-left:6px;vertical-align:2px}
.hint{color:var(--mute);font-size:13px;margin:0 0 12px}.empty{color:var(--faint);font-size:14px}
.row{background:var(--card);border:1px solid var(--line);border-left:3px solid var(--line);border-radius:10px;padding:12px 14px;margin:0 0 10px}
.row.t1{border-left-color:var(--d)}.row.t2{border-left-color:var(--c)}
.head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}h3{font-size:15.5px;margin:0}.sub{color:var(--mute);font-size:12.5px}.job{margin:2px 0 0;color:var(--faint);font-size:12.5px}
.chip{font-size:10.5px;font-weight:700;border-radius:4px;padding:1px 7px;letter-spacing:.03em;border:1px solid var(--line)}
.gA{background:var(--inv);color:var(--oninv);border-color:var(--inv)}.gB{border-color:var(--fg)}.gC{border-style:dashed;color:var(--mute)}
.live.fresh{background:var(--ok);color:#04130d;border-color:var(--ok)}.live.mid{color:var(--c);border-color:var(--c)}.live.old{color:var(--d);border:1px dashed var(--d)}
ul{margin:8px 0 0;padding:0;list-style:none}li{margin:3px 0;color:var(--fg);font-size:14px}
.k{display:inline-block;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;border-radius:4px;padding:1px 6px;margin-right:6px;border:1px solid var(--line);color:var(--mute)}
.k.apply-now,.k.apply-by,.k.backup,.k.replied,.k.accepted,.k.closing,.k.closed,.k.follow-up{background:var(--d);color:#fff;border-color:var(--d)}
.k.going-stale,.k.send-ask,.k.check,.k.nudge,.k.no-reply,.k.drop{color:var(--c);border-color:var(--c)}
.acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.btn{font-size:12.5px;color:var(--fg);text-decoration:none;border:1px solid var(--line);border-radius:6px;padding:3px 10px}.btn:hover{border-color:var(--fg)}
</style></head><body><main>
<header><h1>Work now</h1><a href="/">Back to the board</a><a href="/analytics">Analytics</a></header>
<p class="stamp"><b>${data.counts.now}</b> to do now · <b>${data.counts.soon}</b> soon · ${esc(today)} · refreshes every 2 minutes. Nothing here sends anything.</p>
${sec(1, "Do now", "A referral window has passed, a backup is waiting, someone replied, a posting is closing, or a follow-up is due.")}
${sec(2, "Soon", "Drafts going stale, fresh postings whose referral ask is not out yet, cards with a doubt, and referral rows the sweep will close.")}
</main></body></html>`;
}
