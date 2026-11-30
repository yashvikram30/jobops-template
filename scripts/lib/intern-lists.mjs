/**
 * Community internship / new-grad lists, read as data.
 *
 * Three GitHub repos that aggregate postings from the companies' own ATS feeds and refresh every
 * few hours. They are lists, not boards: a row is company + title + location + apply URL, with no
 * job description. Every adapter therefore returns `titleOnly: true` so board-scout knows there is
 * no JD text to keyword-match and must not drop a row for "no stack keywords".
 *
 *   speedyapply  speedyapply/2027-SWE-College-Jobs   INTERN_INTL.md + NEW_GRAD_INTL.md (markdown tables)
 *                The new-grad file is the only full-time list here, so it is the one that matters most.
 *   surya        SuryaHarikrishnan/2027-internship-tracker   data/listings.json (Simplify + vanshb03, ~15k rows)
 *   zshah        zshah101/Automated-List-Of-Summer-2027-...  data/internships.csv (employer-feed engine)
 *
 * Reality check measured 2026-10-13: ~90% of every list is US onsite, and Surya's list has zero
 * India roles that are not "Indianapolis". The value is the international slice (EU, Singapore,
 * Canada...) and the explicit sponsorship flag, which is passed to lib/reachability.mjs as prose so
 * a "Does Not Offer Sponsorship" row is blocked and an "Offers Sponsorship" row is boosted.
 *
 * Rules as the other scouts: public raw files only, one request per file, no login, no scraping of
 * the HTML pages. USA-only files (NEW_GRAD_USA.md) are skipped unless --include-us.
 */
import { tlsFetch } from "./http.mjs";
const UA = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) JobOps/1.0" };

async function get(url, json = false) {
  const r = await tlsFetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url.split("/").slice(-1)[0]}`);
  return json ? r.json() : r.text();
}

/** One canonical id per apply URL, so the same posting in two lists is one lead. */
export function canonUrl(u = "") {
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|ref|source|src|gh_src|lever-source)/i.test(k)) x.searchParams.delete(k);
    return (x.origin + x.pathname.replace(/\/+$/, "") + x.search).toLowerCase();
  } catch { return String(u).toLowerCase(); }
}

const US_STATES = "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|District of Columbia";
const US_ABBR = "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";
const US_SEGMENT = new RegExp(
  `(,\\s*(${US_ABBR})\\b)|(^(${US_STATES})$)|(,\\s*(${US_STATES})$)|(\\b(USA|U\\.S\\.|United States|US)\\b)|(^(NYC|New York City|SF|Bay Area|Washington, DC|Remote[ -]*(in )?(the )?(US|USA|United States))$)`,
  "i",
);
/**
 * True when every stated place is in the US. "London; New York" is not US-only. A list row with no
 * location returns false (unknown stays unknown).
 */
export function isUsOnly(location = "") {
  const segs = String(location).replace(/\bremote\b/gi, "").split(/;|\s\+\d+\b|\s\|\s/).map((x) => x.trim()).filter(Boolean);
  return segs.length > 0 && segs.every((x) => US_SEGMENT.test(x));
}

/** "Remote - Ontario, Canada", "Remote within Poland", "Remote in USA": remote, but fenced to a place that is not India / APAC / worldwide. */
export const isRegionLockedRemote = (s = "") =>
  /\bremote\s*(?:within|in|only in|across|[-:(,])\s*(?!india\b|asia\b|apac\b|worldwide\b|global\b|anywhere\b|any\b)[a-z]/i.test(s);

const daysAgoIso = (n) => new Date(Date.now() - n * 86400000).toISOString();

/** Sponsorship phrases chosen to land on the existing BLOCKED / OPEN patterns in reachability.mjs. */
function sponsorshipText(s = "") {
  const v = String(s).toLowerCase();
  if (/no[- ]sponsor|does not offer|not offer|citizenship is required|citizen/.test(v)) return "no visa sponsorship";
  if (/^(yes|offers sponsorship|sponsors?)$/.test(v) || /^offers/.test(v)) return "visa sponsorship available";
  return "";
}

// ---------------------------------------------------------------- speedyapply
const SPEEDY = "https://raw.githubusercontent.com/speedyapply/2027-SWE-College-Jobs/main";

function ageToDays(s) {
  const m = String(s).trim().match(/^(\d+)\s*(h|d|w|mo|m)$/i);
  if (!m) return null;
  const n = Number(m[1]);
  return { h: 0, d: n, w: n * 7, mo: n * 30, m: n * 30 }[m[2].toLowerCase()];
}

export function parseSpeedyTable(md, program) {
  const out = [];
  let lastCompany = "";
  for (const line of md.split("\n")) {
    if (!line.startsWith("|") || !line.includes("<a href=")) continue;
    // company | position | location | posting | age   (location never contains a pipe)
    const cells = line.split(/\s\|\s/).map((c) => c.replace(/^\||\|$/g, "").trim());
    if (cells.length < 5) continue;
    const [co, title, location, posting, age] = cells;
    const company = (co.match(/<strong>(.*?)<\/strong>/)?.[1] ?? co.replace(/<[^>]+>/g, "")).trim();
    const url = posting.match(/href="([^"]+)"/)?.[1];
    if (!url) continue;
    // "↳" marks a continuation row of the company above it.
    const name = !company || /^↳$/.test(company) ? lastCompany : company;
    lastCompany = name;
    const d = ageToDays(age);
    out.push({
      id: `lst:${canonUrl(url)}`,
      title: title.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
      company: name,
      url,
      posted: d == null ? null : daysAgoIso(d),
      location: location.replace(/<[^>]+>/g, "").trim(),
      level: program === "new-grad" ? "new grad" : "intern",
      program,
      list: "speedyapply",
    });
  }
  return out;
}

async function speedyapply({ includeUs }) {
  const files = [
    ["INTERN_INTL.md", "intern"],
    ["NEW_GRAD_INTL.md", "new-grad"],
    ...(includeUs ? [["README.md", "intern"], ["NEW_GRAD_USA.md", "new-grad"]] : []),
  ];
  const rows = [];
  for (const [f, program] of files) rows.push(...parseSpeedyTable(await get(`${SPEEDY}/${f}`), program));
  return rows;
}

// ---------------------------------------------------------------- surya
async function surya() {
  const rows = await get("https://raw.githubusercontent.com/SuryaHarikrishnan/2027-internship-tracker/master/data/listings.json", true);
  return rows
    .filter((r) => r.active && r.is_visible !== false && r.url)
    .map((r) => ({
      id: `lst:${canonUrl(r.url)}`,
      title: r.title,
      company: r.company_name,
      url: r.url,
      posted: r.date_posted ? new Date(r.date_posted * 1000).toISOString() : null,
      location: (r.locations ?? []).join("; "),
      sponsorship: sponsorshipText(r.sponsorship),
      terms: (r.terms ?? []).join(", "),
      level: "intern",
      program: "intern",
      list: "surya",
    }));
}

// ---------------------------------------------------------------- zshah
/** RFC-4180-ish CSV reader (quoted fields, doubled quotes, newlines inside quotes). */
export function parseCsv(text) {
  const rows = [];
  let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else if (c !== "\r") f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

async function zshah() {
  const csv = await get("https://raw.githubusercontent.com/zshah101/Automated-List-Of-Summer-2027-and-Fall-2026-Tech-Internships/main/data/internships.csv");
  return parseCsv(csv)
    .filter((r) => r.url && r.title)
    .map((r) => ({
      id: `lst:${canonUrl(r.url)}`,
      title: r.title,
      company: r.company,
      url: r.url,
      posted: r.posted_at || r.first_seen_at || null,
      location: `${r.location ?? ""}${String(r.remote).toLowerCase() === "true" ? " remote" : ""}`.trim(),
      sponsorship: sponsorshipText(r.sponsorship),
      terms: r.season,
      skills: r.skills ?? "",
      level: "intern",
      program: r.program || "intern",
      list: "zshah",
    }));
}

/**
 * Returns board-scout-shaped postings for the three lists. A list that fails is skipped by the
 * caller's per-source try/catch only as a whole, so each list is guarded here to keep the other two.
 */
export async function fetchInternLists({ includeUs = false } = {}) {
  const all = [];
  const errs = [];
  for (const [name, fn] of [["speedyapply", () => speedyapply({ includeUs })], ["surya", surya], ["zshah", zshah]]) {
    try {
      const rows = await fn();
      console.log(`   ${name.padEnd(12)} ${String(rows.length).padStart(5)} rows`);
      all.push(...rows);
    } catch (e) {
      errs.push(`${name}: ${e.message}`);
      console.log(`   ${name.padEnd(12)}  --  unreachable (${e.message}), skipped`);
    }
  }
  if (!all.length) throw new Error(errs.join("; ") || "no list reachable");
  return all.map((r) => ({
    id: r.id,
    title: r.title,
    company: r.company,
    url: r.url,
    posted: r.posted,
    location: r.location,
    level: r.level,
    tags: [r.list, r.program, r.terms].filter(Boolean),
    titleOnly: true,
    // Sponsorship goes in as prose so reachability.mjs decides it with the same patterns as every other scout.
    // A US-only location with no sponsorship offer is a wall by structure, not silence: a US internship
    // runs on a student's CPT / J-1 through their own university, which the user does not have, and the
    // lists' own flag is "Other" for 98% of rows. --include-us keeps them anyway.
    text: `${r.title} ${r.skills ?? ""} ${r.location} ${r.sponsorship ?? ""}${isRegionLockedRemote(`${r.title} ${r.location}`) ? " remote-region-locked" : ""}${
      !includeUs && !/available/.test(r.sponsorship ?? "") && isUsOnly(r.location) ? " US work authorization required" : ""
    }`.trim(),
  }));
}
