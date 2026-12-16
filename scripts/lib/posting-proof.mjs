// Posting proof (the user, 2026-12-07). Sigmoid: a LinkedIn post said "hiring", the lead's only link was the generic
// careers page, no posting was ever opened, and five people were asked to refer him for a role that did not exist.
// Rule: nobody is asked for a referral (and nothing is applied to) until ONE specific posting URL has been opened
// and recorded as verified. This file is the pure half: URL classifier, the verified ledger, and the check that
// consistency.mjs runs over inbox/referrals.md. Going forward only: headings added before CUTOFF are not checked.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const CUTOFF = "2026-12-07";
export const LEDGER = "inbox/.posting-verified.json";
// States where a person is still being asked (or about to be): the ones a false posting wastes.
const ACTIVE = ["queued", "drafted", "accepted", "invite-sent", "ask-sent", "sent", "nudged"];

// Closed or gone? A 404 or 410 always is. A "closed" phrase in the raw HTML also is, except when a person read the live
// page in the browser and says that line is hidden there (Phenom sites ship it in every page; Thales, 2026-12-13).
export function isClosed({ status, text, seen = "", hiddenClosed = false }) {
  if (status === 404 || status === 410) return true;
  const phrase = /no longer (accepting|available)|position (has been|is) (filled|closed)|job (not found|has expired)|this job (is )?(closed|unavailable)|no longer open/i.test(text);
  return phrase && !(hiddenClosed && seen && status === 200);
}

// A generic careers page names no seat. A specific posting has an id, a slug or a query that picks one job.
export function isGenericCareersUrl(url) {
  let u;
  try { u = new URL(url); } catch { return true; }
  const path = u.pathname.replace(/\/+$/, "").toLowerCase();
  if (/linkedin\.com$/.test(u.hostname) && /^\/jobs\/view\/\d+/.test(path)) return false;
  if (/linkedin\.com$/.test(u.hostname) && /^\/(posts|feed|company|in)\b/.test(path)) return true; // a post or page is not a posting
  if (u.search && /[?&](gh_jid|jobid|job_id|jid|reqid|requisitionid|id|lever-source)=/i.test(u.search)) return false;
  const segs = path.split("/").filter(Boolean);
  if (!segs.length) return true;
  const generic = /^(careers?|jobs?|join(-us)?|work-with-us|opportunities|openings|current-openings|early-careers|about|company|team|hiring|life|culture|students?|campus|internships?|programs?|apply)$/;
  if (segs.every((s) => generic.test(s))) return true;
  // job board roots: boards.greenhouse.io/acme, jobs.lever.co/acme, jobs.ashbyhq.com/acme, apply.workable.com/acme
  const host = u.hostname.toLowerCase();
  if (/(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|breezy\.hr|recruitee\.com|bamboohr\.com)$/.test(host) && segs.length <= 1) return true;
  return false;
}

export function loadLedger(root = ROOT) {
  const f = join(root, LEDGER);
  try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}; } catch { return {}; }
}
export const normUrl = (u) => String(u).trim().replace(/[#].*$/, "").replace(/\/+$/, "").replace(/[?&]utm_[^&]*/g, "").toLowerCase();

export function recordVerified(url, info, root = ROOT) {
  const f = join(root, LEDGER);
  mkdirSync(dirname(f), { recursive: true });
  const l = loadLedger(root);
  l[normUrl(url)] = info;
  writeFileSync(f, JSON.stringify(l, null, 2) + "\n");
}

// Returns [{heading, why}] for every new referral heading that has an active person and no proof.
export function checkReferralHeadings(text, ledger = {}) {
  const out = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(/^###\s+(.*)/);
    if (!h) continue;
    const added = (h[1].match(/added\s+(20\d\d-\d\d-\d\d)/i) || [])[1];
    if (!added || added < CUTOFF) continue;
    let active = 0;
    for (let j = i + 1; j < lines.length && !/^#{1,3}\s/.test(lines[j]); j++) {
      if (!/^- \*\*/.test(lines[j]) || !/state:/.test(lines[j])) continue;
      const st = (lines[j].match(/state:\s*([a-z-]+)/i) || [, ""])[1].toLowerCase();
      if (ACTIVE.includes(st)) active++;
    }
    if (!active) continue;
    const url = (h[1].match(/job URL\s+(https?:\/\/[^\s;)]+)/i) || [])[1];
    const name = h[1].slice(0, 70);
    if (!url) out.push({ heading: name, why: "no `job URL` in the heading" });
    else if (isGenericCareersUrl(url)) out.push({ heading: name, why: `job URL is a generic careers page, not one posting (${url})` });
    else if (!ledger[normUrl(url)]) out.push({ heading: name, why: `posting never verified: run node scripts/verify-posting.mjs ${url}` });
  }
  return out;
}
