/**
 * Shared logic for YC job postings — the hard filters, the score, and the Inertia scrape.
 *
 * Two scouts see the same postings by different routes: yc-scout.mjs walks the public job
 * grid, and hn-jobs.mjs arrives at individual postings from HN's `tags=job` stories. They
 * must filter and grade identically, or the same role gets two different grades depending
 * on which channel found it first. Same reason keywords.mjs exists: one source of truth.
 */
import { tlsFetch } from "./http.mjs";
export const YC = "https://www.ycombinator.com";

const dec = (s) => s
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Pull the Inertia page props out of a server-rendered YC page. Null if it isn't one. */
export async function ycProps(url) {
  const res = await tlsFetch(url, { headers: { "user-agent": "Mozilla/5.0 (JobOps scout)" } });
  if (!res.ok) return null;
  const html = await res.text();
  const i = html.indexOf('data-page="');
  if (i < 0) return null;
  const end = html.indexOf('"', i + 11);
  try {
    return JSON.parse(dec(html.slice(i + 11, end))).props;
  } catch {
    return null;
  }
}

/** "about 2 months" / "3 days" / "almost 2 years" / "about 7 hours" -> days, null if unparseable. */
export function toDays(rel) {
  if (!rel) return null;
  const m = String(rel).match(/(\d+)\s*(hour|day|week|month|year)/i);
  if (!m) return /hour|minute/i.test(rel) ? 0 : null;
  const n = Number(m[1]);
  return { hour: n / 24, day: n, week: n * 7, month: n * 30, year: n * 365 }[m[2].toLowerCase()];
}

/** minExperience -> the lowest number of years the posting will consider. */
export function minYears(exp) {
  if (!exp) return 0;
  if (/any|new grad/i.test(exp)) return 0;
  const m = exp.match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

/**
 * The things that make a posting unwinnable regardless of how good the fit is.
 * Returns null to keep, or the name of the reject bucket it died in.
 */
export function rejectReason(j, opts = {}) {
  const { allRoles = false, includeUS = false, maxQuietDays = 30, freshOnly = false } = opts;
  if (!allRoles && j.role !== "eng") return "role";
  if (j.isIncomplete) return "incomplete";
  // The big one. ~73% of YC postings are "US citizen/visa only" — the user needs employer
  // sponsorship abroad (or a role in India / remote), so those are dead on arrival.
  if (!includeUS && /US citizen\/visa only/i.test(j.visa ?? "")) return "visa";
  // Graduating 2027, ~6 months professional. Anything asking 3+ years is a wall, not a stretch.
  if (minYears(j.minExperience) > 2) return "exp";
  // Ghost-job filter: `lastActive` is when the company last signed into WaaS. An old
  // posting from an active company is fine (they leave reqs up); any posting from a
  // company that hasn't logged in for a month is shouting into a void.
  const quiet = toDays(j.lastActive);
  if (quiet !== null && quiet > maxQuietDays) return "quiet";
  if (freshOnly) {
    const age = toDays(j.createdAt);
    if (age !== null && age > 30) return "stale";
  }
  return null;
}

/**
 * Score a posting. Mechanical only — the /yc-scout skill does the judgment pass on top.
 * stack 35 / stage 25 / story 25 / practicals 15 — same weights as /job-scout.
 * `co` is the yc-oss company record (team size, stage, tags) or null.
 */
export function scoreJob(j, co, { matchKeywords, matchStory, isExcludedStack = () => false }) {
  const hay = [j.title, j.companyOneLiner, (j.skills ?? []).join(" "), j.roleSpecificType, (co?.tags ?? []).join(" ")]
    .join(" ").toLowerCase();
  if (isExcludedStack(hay)) return { score: 0, grade: "F", why: ["excluded stack: Rust (the user does not want Rust roles)"], team: co?.team_size ?? null };
  const { strong, weak } = matchKeywords(hay);

  let score = 0;
  const why = [];
  if (strong.length >= 2) { score += 35; why.push(`stack: ${strong.slice(0, 4).join(", ")}`); }
  else if (strong.length === 1) { score += 25; why.push(`stack: ${strong[0]}`); }
  else if (weak.length >= 2) { score += 15; why.push(`stack (weak): ${weak.slice(0, 3).join(", ")}`); }

  const team = co?.team_size ?? null;
  if (team !== null && team <= 15) { score += 25; why.push(`${team}-person team`); }
  else if (team !== null && team <= 50) { score += 15; why.push(`${team}-person team`); }
  else if (team !== null) { score += 5; why.push(`${team}-person team`); }
  else score += 10;
  if (/founding|first engineer|early engineer/i.test(j.title)) { score += 10; why.push("founding-eng seat"); }

  const story = matchStory(hay);
  if (story.length) { score += 25; why.push(`story fit (${story.slice(0, 3).join(", ")}): ExampleApp / web3 projects land here`); }
  else if (weak.length >= 2) score += 10;

  if (/remote/i.test(j.location ?? "")) { score += 6; why.push("remote"); }
  if (/\bIN\b|India|Bengaluru|Bangalore|Delhi|Gurugram|Mumbai|Hyderabad|Pune|Chennai/i.test(j.location ?? "")) { score += 5; why.push("India-based"); }
  // Sponsorship abroad is the user's top priority (facts.yaml target.priority_order), so it outweighs location.
  if (/Will sponsor/i.test(j.visa ?? "")) { score += 10; why.push("will sponsor"); }
  if (minYears(j.minExperience) === 0) { score += 6; why.push("new grads ok"); }
  if (/new grad|graduate|intern|junior|entry|associate/i.test(j.title ?? "")) { score += 6; why.push("title at his level"); }
  const age = toDays(j.createdAt);
  if (age !== null && age <= 14) { score += 5; why.push(`posted ${j.createdAt} ago`); }
  if (j.hiringManager) why.push(`HM: ${j.hiringManager.first_name} ${j.hiringManager.last_name}`);

  const grade = score >= 80 ? "A" : score >= 62 ? "B" : score >= 45 ? "C" : score >= 30 ? "D" : "F";
  return { score, grade, why, team };
}

/** The record shape both scouts write into inbox/*.json. */
export function toHit(j, co, scored, extra = {}) {
  return {
    id: j.id, grade: scored.grade, score: scored.score, company: j.companyName, batch: j.companyBatchName,
    title: j.title, location: j.location, visa: j.visa, minExperience: j.minExperience,
    salaryRange: j.salaryRange, equityRange: j.equityRange, skills: j.skills,
    oneLiner: j.companyOneLiner, createdAt: j.createdAt, lastActive: j.lastActive,
    teamSize: scored.team, stage: co?.stage ?? null, tags: co?.tags ?? [], website: co?.website ?? null,
    hiringManager: j.hiringManager ? `${j.hiringManager.first_name} ${j.hiringManager.last_name}` : null,
    jobUrl: j.url?.startsWith("http") ? j.url : YC + j.url,
    companyUrl: j.companyUrl?.startsWith("http") ? j.companyUrl : YC + j.companyUrl,
    why: scored.why, ...extra,
  };
}

/** yc-oss mirror of YC's own index: team size, stage, tags. Empty map if unreachable. */
export async function ycCompanies() {
  const db = new Map();
  try {
    const res = await tlsFetch("https://yc-oss.github.io/api/companies/hiring.json");
    if (res.ok) for (const c of await res.json()) db.set(c.name.toLowerCase(), c);
  } catch { /* enrichment is optional; the scouts run fine without it */ }
  return db;
}
