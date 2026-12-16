/**
 * company-lists.mjs: keeps the two company lists interconnected (the user, 2026-12-04).
 *
 *   profile/referral-ready.json  companies where people can refer him and only an opening is missing
 *   profile/career-sites.json    the companies whose own careers pages the scout reads every run
 *
 * A company on one list is on the other. `syncLists()` is idempotent:
 *  - referral-ready company with a scriptable `search` block -> a career-sites entry flagged `referral_ready: true`
 *  - career-sites entry flagged `referral_ready: true`        -> a referral-ready stub (people added later with
 *                                                                `referral-ready.mjs person`), search block copied over
 * career-sites.json is hand-formatted, one company per line, so new entries are inserted as text, never re-serialised.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { today } from "./today.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CAREERS = join(ROOT, "profile", "career-sites.json");
const READY = join(ROOT, "profile", "referral-ready.json");
const key = (n) => String(n).toLowerCase().replace(/\s*\(.*?\)\s*/g, "").trim();

/** referral-ready `search` block -> career-sites entry fields (null when the careers scout has no adapter for it) */
export function toCareerEntry(co) {
  const s = co.search;
  if (!s) return null;
  const base = { name: co.name, ats: s.ats };
  if (s.ats === "workday") return { ...base, host: s.host, tenant: s.tenant, site: s.site, referral_ready: true };
  if (s.ats === "oracle-hcm") return { ...base, host: s.host, site: s.site, job_url: s.job_url, referral_ready: true };
  if (["lever", "greenhouse", "ashby"].includes(s.ats)) return { ...base, slug: s.slug, referral_ready: true };
  return null;
}

/** career-sites entry -> the `search` block referral-ready uses */
export function toSearchBlock(e) {
  if (e.ats === "workday") return { ats: "workday", host: e.host, tenant: e.tenant, site: e.site, terms: ["software engineer", "associate software engineer", "graduate", "intern"] };
  if (e.ats === "oracle-hcm") return { ats: "oracle-hcm", host: e.host, site: e.site, job_url: e.job_url };
  return { ats: e.ats, slug: e.slug };
}

export function syncLists({ write = true } = {}) {
  const careersText = readFileSync(CAREERS, "utf8");
  const careers = JSON.parse(careersText);
  const ready = JSON.parse(readFileSync(READY, "utf8"));
  const report = { addedToCareers: [], addedToReady: [], browserOnly: [] };

  const have = new Set(careers.companies.map((c) => key(c.name)));
  let text = careersText;
  for (const co of ready.companies) {
    if (have.has(key(co.name))) continue;
    const entry = toCareerEntry(co);
    if (!entry) { report.browserOnly.push(co.name); continue; }
    const line = "    { " + Object.entries(entry).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ") + " }";
    const close = text.lastIndexOf("]");
    const before = text.slice(0, close).replace(/\s*$/, "");
    text = `${before}${before.endsWith(",") ? "" : ","}\n${line}\n  ${text.slice(close)}`;
    have.add(key(co.name));
    report.addedToCareers.push(co.name);
  }
  if (report.addedToCareers.length) {
    JSON.parse(text); // refuse to write anything that is not valid JSON
    if (write) writeFileSync(CAREERS, text);
  }

  const onReady = new Set(ready.companies.map((c) => key(c.name)));
  for (const e of careers.companies) {
    if (!e.referral_ready || onReady.has(key(e.name))) continue;
    ready.companies.push({
      name: e.name, added: today(), why: "Added from profile/career-sites.json (flagged referral_ready).", seat: "", ask_first: "", needs: "",
      search: toSearchBlock(e), linkedin_jobs: `https://www.linkedin.com/company/${key(e.name).replace(/[^a-z0-9]+/g, "-")}/jobs/`, people: [],
    });
    report.addedToReady.push(e.name);
  }
  if (report.addedToReady.length && write) writeFileSync(READY, JSON.stringify(ready, null, 2) + "\n");
  return report;
}
