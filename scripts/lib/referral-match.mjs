/**
 * referral-match.mjs: which people in inbox/referrals.md can refer you for one posting. Pure: give it the people
 * from loadReferrals() and the job; it returns them ranked, with a plain-words state and a summary the next-steps
 * logic reads. The file is parsed in one place (referrals.mjs); this only matches and describes.
 *
 * Matching is by company (canonical key), never by substring. A company with several postings (Amazon has six)
 * returns everyone for the company, and marks the ones whose `### Company, role` heading shares a word with this
 * posting's role as "posting" and the rest as "company", so the UI can say which is which.
 */
import { canon } from "./state.mjs";

const GROUP_ORDER = { replied: 0, waiting: 1, todo: 2, closed: 3 };
const DEGREE_ORDER = { "1st": 0, "2nd": 1, "3rd": 2, "": 3 };
const WAITING = new Set(["invite-sent", "ask-sent", "inmail-sent", "sent", "nudged"]);
/** A referral note often ends with the profile URL, which the card shows as a link already. */
export const cleanWhy = (t) => String(t || "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").replace(/[\s.]+$/, "").trim();
const words = (t) => new Set(String(t || "").toLowerCase().match(/[a-z0-9+#]{4,}/g) || []);
const STOP = new Set(["with", "from", "full", "time", "remote", "india", "years", "year", "engineer", "software", "developer", "intern", "internship"]);

const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const ago = (date, today) => { if (!date) return ""; const d = dayDiff(today, date); return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`; };

/** The state as a person would say it. */
export function stateText(p, today) {
  const when = ago(p.date, today);
  switch (p.state) {
    case "queued": return "Not contacted yet";
    case "drafted": return "Message drafted, not sent";
    case "accepted": return "Accepted your invite. Send the ask";
    case "invite-sent": return `Invite sent ${when}`.trim();
    case "ask-sent": return `Ask sent ${when}`.trim();
    case "inmail-sent": return `InMail sent ${when}`.trim();
    case "sent": return `Message sent ${when}`.trim();
    case "nudged": return `Nudged ${when}`.trim();
    case "replied": return "Replied. Read it";
    case "referred": return "Referred you";
    case "no-reply": return "No reply";
    case "closed": return "Closed";
    case "dropped": return "Dropped";
    default: return p.stateRaw || p.state;
  }
}

export function referralsForJob(people, { company, role = "" }, today) {
  const key = canon(company);
  if (!key) return { people: [], summary: summarize([]) };
  const mine = words(role);
  for (const w of [...mine]) if (STOP.has(w)) mine.delete(w);
  const out = [];
  for (const p of people || []) {
    const headCompany = String(p.job || "").split(",")[0];
    if (canon(p.company) !== key && canon(headCompany) !== key) continue;
    const head = words(String(p.job || "").split(",").slice(1).join(" "));
    const shares = [...head].some((w) => mine.has(w));
    const sole = !String(p.job || "").includes(",");
    out.push({
      name: p.name, role: p.role, company: p.company, degree: p.degree || "", mutuals: p.mutuals || "",
      state: p.state, group: p.group, stateText: stateText(p, today), date: p.date || "", why: cleanWhy(p.why), url: p.url || "",
      drafts: (p.drafts || []).map((d) => ({ label: d.label, text: d.text })),
      scope: shares || sole || mine.size === 0 ? "posting" : "company",
      nudgeDue: !!p.nudgeDue,
    });
  }
  out.sort((a, b) =>
    (a.scope === b.scope ? 0 : a.scope === "posting" ? -1 : 1) ||
    (GROUP_ORDER[a.group] - GROUP_ORDER[b.group]) ||
    (DEGREE_ORDER[a.degree] - DEGREE_ORDER[b.degree]) ||
    a.name.localeCompare(b.name));
  return { people: out, summary: summarize(out) };
}

/** What the lane rule needs: has an ask gone out, did anyone refer, who is still to contact. */
export function summarize(people) {
  const active = people.filter((p) => !["no-reply", "closed", "dropped"].includes(p.state));
  const referred = people.find((p) => p.state === "referred") || null;
  const sent = active.filter((p) => WAITING.has(p.state) || p.state === "replied");
  const todo = active.filter((p) => ["queued", "drafted", "accepted"].includes(p.state));
  return {
    total: people.length,
    referred: referred ? referred.name : null,
    askSent: sent.length > 0,
    sentNames: sent.map((p) => p.name),
    toContact: todo.length,
    toContactNames: todo.map((p) => p.name),
    replied: active.filter((p) => p.state === "replied").map((p) => p.name),
    allClosed: people.length > 0 && active.length === 0,
  };
}

/**
 * The message to send a person right now, from the drafts under their line in referrals.md, or null when there is
 * nothing to send (already sent and waiting, replied, closed). Chosen by where they stand:
 *   not contacted or drafted   the first message: an invite note, or the direct message for a 1st-degree connection
 *   accepted                   the ask that follows an accepted invite
 *   a nudge is due             the nudge
 * Pure. The label is the bold line above the draft in the file, so the page can say what it is copying.
 */
export function pickMessage(p) {
  const drafts = (p.drafts || []).filter((d) => d && d.text && String(d.text).trim());
  if (!drafts.length) return null;
  const by = (re) => drafts.find((d) => re.test(d.label || ""));
  let hit = null;
  if (p.nudgeDue && ["invite-sent", "ask-sent", "inmail-sent", "sent", "nudged"].includes(p.state)) hit = by(/nudge|follow[- ]?up/i);
  else if (p.state === "accepted") hit = by(/stage 2|the ask|referral ask|\bask\b/i) || null;
  else if (p.state === "queued" || p.state === "drafted") hit = by(/stage 1|invite|connection note/i) || by(/direct message|^message$/i) || drafts.find((d) => !/nudge|follow[- ]?up|stage 2|the ask/i.test(d.label || "")) || null;
  return hit ? { label: String(hit.label || "Message").replace(/\s*\(.*$/, "").trim() || "Message", text: String(hit.text).trim() } : null;
}
