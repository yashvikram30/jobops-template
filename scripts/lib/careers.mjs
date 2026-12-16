/**
 * Company careers pages, read through the hiring systems' own public endpoints.
 *
 * Big employers (Intel, PwC, NVIDIA, Salesforce, Adobe...) and most product companies do not run
 * their own job board: they run one of a handful of hiring systems, and each of those serves the
 * career page from an unauthenticated JSON endpoint. One adapter per system therefore covers many
 * companies. The list of companies lives in profile/career-sites.json so the user can edit it.
 *
 *   workday     POST https://{host}/wday/cxs/{tenant}/{site}/jobs      (Intel, PwC, NVIDIA, ...)
 *   greenhouse  GET  boards-api.greenhouse.io/v1/boards/{slug}/jobs     (Stripe, Databricks, ...)
 *   lever       GET  api.lever.co/v0/postings/{slug}?mode=json           (Palantir, Spotify)
 *   ashby       GET  api.ashbyhq.com/posting-api/job-board/{slug}        (Ramp, Notion, OpenAI)
 *   amazon      GET  amazon.jobs/en/search.json                          (Amazon's own portal)
 *
 * Rules, same as the rest of the scouts:
 *  - Requests go through lib/http.mjs: a Chrome TLS fingerprint via curl_cffi (the user, 2026-10-13),
 *    because Node's own handshake is what several of these front doors 403. A 403/429 that survives
 *    that is a bot wall: report the company as unreachable and move on. Never solve a captcha, never
 *    send a credential or a cookie, never retry a wall in a loop. (Cognizant, Accenture and Deloitte
 *    sit behind one; see profile/channel-strategies.md.)
 *  - Only endpoints the company's own public career page calls. No credential is ever extracted
 *    from page source.
 *  - Polite: one request at a time per company, ~0.4s apart, and a hard cap on detail fetches.
 *  - Pre-filter by title and place BEFORE fetching details, so a 1,700-job tenant costs a handful
 *    of requests, not 1,700.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENG_HINT, NON_ENG, SENIOR_TITLE } from "./titles.mjs";
import { tlsFetch } from "./http.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CONFIG = join(ROOT, "profile", "career-sites.json");
const UA = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) JobOps/1.0" };
const DELAY = 400;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const decode = (s = "") =>
  String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ")
    // Numeric entities: HP ships "10+ years" as "10&#43; years", which hid the bar from every years check.
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
/** HTML (possibly entity-escaped HTML, as Greenhouse ships it) to plain text. */
const text = (s = "") => decode(decode(s)).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

async function req(url, { method = "GET", body } = {}) {
  const r = await tlsFetch(url, {
    method,
    headers: { ...UA, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 403 || r.status === 429) throw new Error(`bot wall (${r.status})`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// Places the user can take without a visa: India, plus remote. Japan is included only so a role can be
// seen; reachability.mjs still decides (it is reachable only with a sponsorship signal).
const PLACE_DEFAULT = /\b(india|bengaluru|bangalore|mumbai|delhi|gurugram|gurgaon|hyderabad|pune|noida|chennai|kolkata|japan|tokyo|osaka|yokohama|remote|anywhere|worldwide|apac|asia)\b/i;
// With --abroad: the developed countries he wants to relocate to (reachability still needs a
// sponsorship signal before any of these counts as open).
const COUNTRY_DEFAULT = /\b(india|japan)\b/i;
const COUNTRY_ABROAD = /\b(india|japan|united states|usa|united kingdom|uk|canada|germany|netherlands|singapore|australia|ireland|france|switzerland|sweden|denmark|united arab emirates|uae)\b/i;

const titleOk = (t = "") => ENG_HINT.test(t) && !NON_ENG.test(t) && !SENIOR_TITLE.test(t);

/** "Posted Today" / "Posted 6 Days Ago" / "Posted 30+ Days Ago" -> ISO date (30+ is treated as 31). */
function workdayPosted(s = "") {
  const d = /today/i.test(s) ? 0 : /yesterday/i.test(s) ? 1 : (s.match(/(\d+)\+?\s*days?/i) || [])[1];
  return d == null ? null : new Date(Date.now() - (/\+/.test(s) ? 31 : Number(d)) * 86400000).toISOString();
}
const age = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 86400000 : 999);

// ---------------------------------------------------------------- adapters

async function workday(co, o) {
  const base = `https://${co.host}/wday/cxs/${co.tenant}/${co.site}`;
  const countryRe = o.abroad ? COUNTRY_ABROAD : COUNTRY_DEFAULT;
  const listed = new Map();

  // One empty-search call returns this tenant's own location facet (ids are per tenant), so the
  // country filter is applied server-side instead of paging through thousands of jobs.
  const first = await req(`${base}/jobs`, { method: "POST", body: { appliedFacets: {}, limit: 1, offset: 0, searchText: "" } });
  await sleep(DELAY);
  const groups = [];
  const dig = (nodes) => (nodes ?? []).forEach((f) => {
    if (f.facetParameter && /^location/i.test(f.facetParameter) && (f.values ?? []).some((v) => v.id)) groups.push(f);
    if (f.values) dig(f.values.filter((v) => v.values || v.facetParameter));
  });
  dig(first.facets);
  // Apply exactly ONE location group. Workday ANDs separate facets, so sending both a country
  // group and a city group ("India" AND "Remote India") matches almost nothing (Adobe did exactly
  // that: 10 candidates fell to 0). Prefer the country-level group when the tenant has one.
  const pick = (g) => ({ g, ids: g.values.filter((v) => v.id && countryRe.test(v.descriptor ?? "")).map((v) => v.id) });
  const usable = groups.map(pick).filter((x) => x.ids.length)
    .sort((a, b) => Number(/country/i.test(b.g.facetParameter)) - Number(/country/i.test(a.g.facetParameter)) || b.ids.length - a.ids.length);
  if (!usable.length) return []; // nothing in this tenant in the wanted countries
  const applied = { [usable[0].g.facetParameter]: usable[0].ids };

  for (const term of o.terms) {
    const res = await req(`${base}/jobs`, { method: "POST", body: { appliedFacets: applied, limit: 20, offset: 0, searchText: term } });
    await sleep(DELAY);
    for (const p of res.jobPostings ?? []) if (p.externalPath && !listed.has(p.externalPath)) listed.set(p.externalPath, p);
  }

  const keep = [...listed.values()]
    .filter((p) => titleOk(p.title))
    .map((p) => ({ p, posted: workdayPosted(p.postedOn) }))
    .sort((a, b) => age(a.posted) - age(b.posted))
    .slice(0, o.detailCap);

  const out = [];
  for (const { p, posted } of keep) {
    let info = {};
    try { info = (await req(`${base}${p.externalPath}`)).jobPostingInfo ?? {}; } catch { /* keep the list-level row */ }
    await sleep(DELAY);
    out.push({
      id: `wd:${co.tenant}:${info.jobReqId ?? p.externalPath}`,
      title: p.title,
      company: co.name,
      url: info.externalUrl || `https://${co.host}/en-US/${co.site}${p.externalPath}`,
      posted,
      location: p.locationsText ?? info.location ?? "",
      text: `${p.title} ${p.locationsText ?? ""} ${info.timeType ?? ""} ${text(info.jobDescription).slice(0, 6000)}`,
    });
  }
  return out;
}

async function greenhouse(co, o) {
  const list = (await req(`https://boards-api.greenhouse.io/v1/boards/${co.slug}/jobs`)).jobs ?? [];
  const keep = list
    .filter((j) => titleOk(j.title) && (o.abroad || PLACE_DEFAULT.test(j.location?.name ?? "")))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    .slice(0, o.detailCap);
  const out = [];
  for (const j of keep) {
    let content = "";
    try { content = (await req(`https://boards-api.greenhouse.io/v1/boards/${co.slug}/jobs/${j.id}`)).content ?? ""; } catch { /* list-level only */ }
    await sleep(DELAY);
    out.push({
      id: `gh:${co.slug}:${j.id}`,
      title: j.title,
      company: co.name,
      url: j.absolute_url,
      posted: j.first_published ?? j.updated_at,
      location: j.location?.name ?? "",
      text: `${j.title} ${j.location?.name ?? ""} ${text(content).slice(0, 6000)}`,
    });
  }
  return out;
}

async function lever(co, o) {
  const list = await req(`https://api.lever.co/v0/postings/${co.slug}?mode=json`);
  return list
    .map((j) => ({ j, where: [j.categories?.location, ...(j.categories?.allLocations ?? []), j.workplaceType].filter(Boolean).join(", ") }))
    .filter(({ j, where }) => titleOk(j.text) && (o.abroad || PLACE_DEFAULT.test(where)))
    .sort((a, b) => b.j.createdAt - a.j.createdAt)
    .slice(0, o.detailCap)
    .map(({ j, where }) => ({
      id: `lv:${co.slug}:${j.id}`,
      title: j.text,
      company: co.name,
      url: j.hostedUrl,
      posted: j.createdAt ? new Date(j.createdAt).toISOString() : null,
      location: where,
      text: `${j.text} ${where} ${String(j.descriptionPlain ?? "").slice(0, 6000)}`,
    }));
}

async function ashby(co, o) {
  const { jobs = [] } = await req(`https://api.ashbyhq.com/posting-api/job-board/${co.slug}`);
  return jobs
    .map((j) => ({ j, where: [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location ?? s), j.isRemote ? "remote" : ""].filter(Boolean).join(", ") }))
    .filter(({ j, where }) => j.isListed !== false && titleOk(j.title) && (o.abroad || PLACE_DEFAULT.test(where)))
    .sort((a, b) => Date.parse(b.j.publishedAt) - Date.parse(a.j.publishedAt))
    .slice(0, o.detailCap)
    .map(({ j, where }) => ({
      id: `ab:${co.slug}:${j.id}`,
      title: j.title.trim(),
      company: co.name,
      url: j.jobUrl,
      posted: j.publishedAt ?? null,
      location: where,
      text: `${j.title} ${where} ${String(j.descriptionPlain ?? "").slice(0, 6000)}`,
    }));
}

async function amazon(co, o) {
  const places = o.abroad ? ["India", "Japan", "United States", "United Kingdom", "Canada", "Germany"] : ["India", "Japan"];
  const seen = new Map();
  for (const loc of places) {
    for (const q of ["software development engineer", "software engineer intern", "university graduate software"]) {
      const url = `https://www.amazon.jobs/en/search.json?base_query=${encodeURIComponent(q)}&loc_query=${encodeURIComponent(loc)}&result_limit=20&sort=recent`;
      try {
        for (const j of (await req(url)).jobs ?? []) if (!seen.has(j.id_icims ?? j.id)) seen.set(j.id_icims ?? j.id, j);
      } catch (e) { if (/bot wall/.test(e.message)) throw e; }
      await sleep(DELAY);
    }
  }
  // loc_query is fuzzy: a search for "India" also returns roles in Poland and Seattle, so the
  // country is checked on the result itself (Amazon's country_code is ISO-3: IND, JPN, ...).
  const wantCountry = (j) => o.abroad || /^(IND|JPN)$/i.test(j.country_code ?? "") || /remote/i.test(j.location ?? "");
  return [...seen.values()]
    .filter((j) => wantCountry(j) && titleOk(j.title))
    .map((j) => ({
      id: `amz:${j.id_icims ?? j.id}`,
      title: j.title,
      company: "Amazon",
      url: `https://www.amazon.jobs${j.job_path}`,
      posted: j.posted_date ? new Date(j.posted_date).toISOString() : null,
      location: j.normalized_location ?? j.location ?? "",
      text: `${j.title} ${j.normalized_location ?? ""} ${j.is_intern ? "internship" : ""} ${j.university_job ? "university graduate new grad" : ""} ${text(j.description).slice(0, 1200)} ${text(j.basic_qualifications).slice(0, 900)}`,
    }));
}

// Oracle HCM candidate-experience sites (Akamai): public hcmRestApi, keyword finder, newest first.
async function oracleHcm(co, o) {
  const base = `https://${co.host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions`;
  const seen = new Map();
  for (const kw of o.terms) {
    const url = `${base}?onlyData=true&expand=requisitionList&finder=${encodeURIComponent(`findReqs;siteNumber=${co.site},keyword=${kw},limit=50,sortBy=POSTING_DATES_DESC`)}`;
    try {
      for (const j of (await req(url)).items?.[0]?.requisitionList ?? []) seen.set(j.Id, j);
    } catch (e) { if (/bot wall/.test(e.message)) throw e; }
    await sleep(DELAY);
  }
  return [...seen.values()]
    .filter((j) => titleOk(j.Title) && (o.abroad || j.PrimaryLocationCountry === "IN" || PLACE_DEFAULT.test(j.PrimaryLocation ?? "")))
    .slice(0, o.detailCap)
    .map((j) => ({
      id: `oh:${co.host}:${j.Id}`,
      title: j.Title,
      company: co.name,
      url: co.job_url.replace("{id}", j.Id),
      posted: j.PostedDate ?? null,
      location: `${j.PrimaryLocation ?? j.PrimaryLocationCountry ?? ""} ${j.WorkplaceTypeCode ?? ""}`.trim(),
      text: `${j.Title} ${j.PrimaryLocation ?? ""} ${text(j.ShortDescriptionStr ?? "").slice(0, 1200)}`,
    }));
}

const ADAPTERS = { workday, greenhouse, lever, ashby, amazon, "oracle-hcm": oracleHcm };

// ---------------------------------------------------------------- entry point

export function loadCareerConfig() {
  if (!existsSync(CONFIG)) throw new Error("profile/career-sites.json is missing");
  return JSON.parse(readFileSync(CONFIG, "utf8"));
}

/**
 * Fetch every configured company and return normalized postings for board-scout's pipeline
 * (title / company / url / posted / location / text). One dead company never costs the others.
 */
export async function fetchCareers({ abroad = false, only = null, log = console.log } = {}) {
  const cfg = loadCareerConfig();
  const o = { abroad, terms: cfg.terms ?? ["software engineer", "graduate intern"], detailCap: cfg.detail_cap ?? 10 };
  const companies = (cfg.companies ?? []).filter((c) => !only || c.name.toLowerCase().includes(only.toLowerCase()));
  const all = [];
  const failed = [];
  const queue = [...companies];

  // A small pool: companies are independent hosts, but each one stays strictly sequential.
  const worker = async () => {
    while (queue.length) {
      const co = queue.shift();
      try {
        const rows = await ADAPTERS[co.ats](co, o);
        all.push(...rows);
        log(`    ${co.name.padEnd(22)} ${String(rows.length).padStart(3)} candidates (${co.ats})`);
      } catch (e) {
        failed.push(`${co.name}: ${e.message}`);
        log(`    ${co.name.padEnd(22)}  --  ${e.message}, skipped`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (!all.length && failed.length === companies.length) throw new Error(`every company failed (${failed[0]})`);
  return all;
}
