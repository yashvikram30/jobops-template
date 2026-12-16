/**
 * Digest of company-careers seats in India or remote (the user, 2026-12-08).
 *
 * board-scout only printed NEW postings graded A to C, and its seen-file hid anything reported once,
 * so a seat that passed the title and place filters could be dropped three different ways without a
 * line saying so (HP Agentic AI Engineer, Intel Cloud SDE, Akamai Data Engineer II were all
 * in the feed and nowhere in a report). The digest lists every such seat, every run, with the
 * reason it did or did not become a hit and the years bar read from the body.
 */
const IN_PLACE = /\b(india|bengaluru|bangalore|mumbai|delhi|gurugram|gurgaon|hyderabad|pune|noida|chennai|kolkata|remote|apac|asia)\b/i;
// "5+ years of experience", "3-5 years' experience", "minimum 2 years", "experience of 4 years"
import { MID_LEVEL_TITLE } from "./titles.mjs";
const YEARS = /\b(\d+)\s*\+?\s*(?:(?:-|–|to)\s*\d+\s*)?\+?\s*(?:yrs?|years?)\b[^.]{0,40}\b(?:experience|exp\b)|\b(?:minimum|at least|min\.?)\s*(?:of\s*)?(\d+)\s*\+?\s*(?:yrs?|years?)\b|\bexperience\s*(?:of|:)?\s*(\d+)\s*\+?\s*(?:yrs?|years?)\b/i;

export const yearsBar = (text = "") => {
  const m = String(text).match(YEARS);
  return m ? Number(m[1] ?? m[2] ?? m[3]) : null;
};

/**
 * rows: postings after the title filter. judge(row) -> { status, reason }.
 * Returns India or remote rows, each with years and status, readable first.
 */
export function buildDigest(rows, judge) {
  const order = { "new": 0, "seen": 1, "keyword-miss": 2, "excluded": 3, "blocked": 3, "level-2": 4 };
  return rows
    .filter((r) => IN_PLACE.test(r.location ?? ""))
    .map((r) => {
      const j = MID_LEVEL_TITLE.test(r.title) ? { status: "level-2", reason: "SDE 2 / Engineer II title: about 2 to 4 years, not for a 2027 grad" } : judge(r);
      const years = yearsBar(r.text);
      return { company: r.company, title: r.title, location: r.location, url: r.url, posted: r.posted ?? null,
        years, status: j.status, reason: j.reason ?? "", reads: years == null ? "years not stated, read the posting" : years > 2 ? `asks ${years}+ years` : `asks ${years} years or less` };
    })
    .sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || (a.years ?? 0) - (b.years ?? 0) || a.company.localeCompare(b.company));
}
