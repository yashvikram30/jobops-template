#!/usr/bin/env node
/**
 * referral-ready.mjs: the list of companies where people can already refer the user and only an opening is missing
 * (the user, 2026-12-02). Data: profile/referral-ready.json.
 *
 *   node scripts/referral-ready.mjs list                       companies, who to ask first, what the referrer needs
 *   node scripts/referral-ready.mjs check [--company Visa]     search each company's own careers feed for a fitting opening
 *   node scripts/referral-ready.mjs add <company> "<why>"      add a company (add people by editing the json through this script's `person`)
 *   node scripts/referral-ready.mjs person <company> "<name>" "<role>" "<relation>" <profile-url>
 *
 * `check` keeps India, remote and Bengaluru-type seats at entry level (shared title filter, no Rust), drops anything already
 * in inbox/leads.md or applications/tracker.md, and writes inbox/referral-ready-DATE.json. It adds nothing: the session reads
 * each survivor's posting, then adds the real ones with scripts/add-leads.mjs and runs `company-playbook.mjs brief <company>`.
 * A company whose feed is not scriptable (no `search`) is printed with its LinkedIn company Jobs link for the browser half.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tlsFetch } from "./lib/http.mjs";
import { ENG_HINT, NON_ENG, SENIOR_TITLE } from "./lib/titles.mjs";
import { today } from "./lib/today.mjs";
import { syncLists } from "./lib/company-lists.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILE = join(ROOT, "profile/referral-ready.json");
const load = () => JSON.parse(readFileSync(FILE, "utf8"));
const save = (d) => writeFileSync(FILE, JSON.stringify(d, null, 2) + "\n");
const read = (f) => (existsSync(join(ROOT, f)) ? readFileSync(join(ROOT, f), "utf8") : "");

const PLACE = /\b(india|bengaluru|bangalore|mumbai|delhi|gurugram|gurgaon|hyderabad|pune|noida|chennai|kolkata|worldwide|anywhere)\b/i; // a bare "remote" is not enough: Remote Brazil or Remote Poland is not open to him
const MID_LEVEL = /\b(II|III|IV|V|[2-5])\b/; // "Software Engineer II", "SDE 2": above entry level
const RUST = /\brust\b/i;
const YEARS = /\b([3-9]|1\d)\s*\+?\s*(?:-\s*\d+\s*)?(?:years|yrs)\b/i;
const titleOk = (t = "") => !MID_LEVEL.test(t) && ENG_HINT.test(t) && !NON_ENG.test(t) && !SENIOR_TITLE.test(t) && !RUST.test(t);
const decode = (s = "") => String(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, init = {}) {
  const r = await tlsFetch(url, { ...init, headers: { "user-agent": "Mozilla/5.0", accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers || {}) } });
  if (r.status === 403 || r.status === 429) throw new Error(`bot wall (${r.status})`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function oracleHcm(co) {
  const s = co.search, base = `https://${s.host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions`;
  const seen = new Map();
  for (const kw of s.terms || ["software engineer", "developer", "intern", "graduate"]) {
    const url = `${base}?onlyData=true&expand=requisitionList&finder=${encodeURIComponent(`findReqs;siteNumber=${s.site},keyword=${kw},limit=50,sortBy=POSTING_DATES_DESC`)}`;
    try {
      const res = await getJson(url);
      for (const j of res.items?.[0]?.requisitionList ?? []) seen.set(j.Id, j);
    } catch (e) { console.error(`  ${co.name}: "${kw}" failed (${e.message})`); }
    await sleep(500);
  }
  return [...seen.values()]
    .filter((j) => titleOk(j.Title) && (j.PrimaryLocationCountry === "IN" || PLACE.test(j.PrimaryLocation || "")))
    .map((j) => ({ id: String(j.Id), title: j.Title, url: s.job_url.replace("{id}", j.Id), posted: j.PostedDate || null, location: `${j.PrimaryLocation || j.PrimaryLocationCountry || ""} ${j.WorkplaceTypeCode || ""}`.trim() }));
}

async function workday(co) {
  const s = co.search, base = `https://${s.host}/wday/cxs/${s.tenant}/${s.site}`;
  const seen = new Map();
  for (const term of s.terms) {
    try {
      const res = await getJson(`${base}/jobs`, { method: "POST", body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: term }) });
      for (const p of res.jobPostings ?? []) if (p.externalPath) seen.set(p.externalPath, p);
    } catch (e) { console.error(`  ${co.name}: "${term}" failed (${e.message})`); }
    await sleep(600);
  }
  const out = [];
  for (const p of seen.values()) {
    if (!titleOk(p.title) || !PLACE.test(p.locationsText || "")) continue;
    let info = {};
    try { info = (await getJson(`${base}${p.externalPath}`)).jobPostingInfo ?? {}; } catch { /* list row only */ }
    await sleep(600);
    out.push({ id: String(info.jobReqId || p.externalPath), ref: info.jobReqId || null, title: p.title, url: info.externalUrl || `https://${s.host}/en-US/${s.site}${p.externalPath}`, posted: info.startDate || p.postedOn || null, location: p.locationsText || "", years: decode(info.jobDescription).match(YEARS)?.[0] || null });
  }
  return out;
}

async function lever(co) {
  const list = await getJson(`https://api.lever.co/v0/postings/${co.search.slug}?mode=json`);
  return list.filter((j) => titleOk(j.text) && !YEARS.test(String(j.descriptionPlain || ""))).map((j) => ({ id: j.id, title: j.text, url: j.hostedUrl, posted: j.createdAt ? new Date(j.createdAt).toISOString().slice(0, 10) : null, location: [j.categories?.location, j.workplaceType].filter(Boolean).join(", "), years: String(j.descriptionPlain || "").match(YEARS)?.[0] || null }));
}

async function greenhouse(co) {
  const res = await getJson(`https://boards-api.greenhouse.io/v1/boards/${co.search.slug}/jobs?content=true`);
  return (res.jobs ?? []).filter((j) => titleOk(j.title) && PLACE.test(j.location?.name || "") && !YEARS.test(decode(j.content || ""))).map((j) => ({ id: String(j.id), title: j.title, url: j.absolute_url, posted: j.first_published || j.updated_at || null, location: j.location?.name || "" }));
}

// PeopleStrong candidate portal (BMW TechWorks): public POST job list; `offset` is moved until a page adds nothing new.
async function peoplestrong(co) {
  const seen = new Map();
  for (let offset = 0; offset < 1000; offset += 50) {
    const res = await getJson(`https://${co.search.host}/api/cp/rest/altone/cp/jobs/v1?offset=${offset}&limit=50`, { method: "POST", body: "{}" });
    const before = seen.size;
    for (const j of res.response ?? []) seen.set(j.jobCode, j);
    if (seen.size === before || seen.size >= (res.totalRecords ?? 0)) break;
    await sleep(600);
  }
  return [...seen.values()]
    .filter((j) => titleOk(j.jobTitle) && Number.parseInt(j.expRange, 10) <= 2 && !(j.jobClosureDate && j.jobClosureDate < today())
      && !RUST.test((j.skills?.goodtohave ?? []).concat(j.skills?.mustTohave ?? []).join(" ")))
    .map((j) => ({ id: j.jobCode, ref: j.jobCode, title: j.jobTitle, url: j.jobDetailUrl, posted: j.jobPostedDate || null, location: j.locationHierarchy || "", years: j.expRange }));
}

const ADAPTERS = { "oracle-hcm": oracleHcm, workday, lever, greenhouse, peoplestrong };

async function check(only) {
  const sy = syncLists(); // keep profile/career-sites.json and this list in step (the user, 2026-12-04)
  if (sy.addedToCareers.length || sy.addedToReady.length) console.log(`lists synced: +careers ${sy.addedToCareers.join(", ") || "none"}; +referral-ready ${sy.addedToReady.join(", ") || "none"}`);
  const d = load(), known = (read("inbox/leads.md") + "\n" + read("applications/tracker.md")).toLowerCase();
  const result = { date: today(), companies: [] };
  for (const co of d.companies) {
    if (only && !co.name.toLowerCase().includes(only.toLowerCase())) continue;
    const row = { company: co.name, ask_first: co.ask_first, needs: co.needs, linkedin_jobs: co.linkedin_jobs, scripted: !!co.search, status: "ok", openings: [], already_known: 0 };
    if (!co.search) row.status = "browser-only";
    else {
      try {
        const found = await ADAPTERS[co.search.ats](co);
        for (const j of found) {
          if (known.includes(String(j.url).toLowerCase()) || known.includes(`/${j.id}`) || (j.ref && known.includes(String(j.ref).toLowerCase()))) row.already_known++;
          else row.openings.push(j);
        }
      } catch (e) { row.status = `failed: ${e.message}`; }
    }
    result.companies.push(row);
  }
  writeFileSync(join(ROOT, `inbox/referral-ready-${result.date}.json`), JSON.stringify(result, null, 2) + "\n");
  for (const r of result.companies) {
    console.log(`\n## ${r.company}  [${r.status}]  ask first: ${r.ask_first}`);
    console.log(`   referrer needs: ${r.needs}`);
    if (!r.openings.length) console.log(`   no new fitting opening in the feed (${r.already_known} already known). Browser half: ${r.linkedin_jobs}`);
    for (const j of r.openings) console.log(`   NEW  ${j.title} | ${j.location} | posted ${j.posted || "?"}${j.ref ? ` | ${j.ref}` : ""}${j.years ? ` | asks ${j.years}` : ""}\n        ${j.url}`);
  }
  console.log(`\nwrote inbox/referral-ready-${result.date}.json. Read each NEW posting, add the real ones with scripts/add-leads.mjs, then run company-playbook.mjs brief <company>.`);
}

const [cmd, ...a] = process.argv.slice(2);
if (cmd === "list") {
  for (const c of load().companies) {
    console.log(`\n## ${c.name} (since ${c.added}) | seat: ${c.seat}\n   ask first: ${c.ask_first} | needs: ${c.needs}\n   why: ${c.why}`);
    for (const p of c.people) console.log(`   - ${p.name}, ${p.role} (${p.relation}) ${p.profile}`);
  }
} else if (cmd === "sync") {
  const r = syncLists(); console.log(`career-sites +${r.addedToCareers.join(", ") || "none"}; referral-ready +${r.addedToReady.join(", ") || "none"}; no scriptable feed (browser only): ${r.browserOnly.join(", ") || "none"}`);
} else if (cmd === "check") {
  const i = a.indexOf("--company");
  await check(i >= 0 ? a[i + 1] : null);
} else if (cmd === "add" && a[0]) {
  const d = load();
  if (d.companies.some((c) => c.name.toLowerCase() === a[0].toLowerCase())) { console.error("already on the list"); process.exit(1); }
  d.companies.push({ name: a[0], added: today(), why: a[1] || "", seat: "", ask_first: "", needs: "", linkedin_jobs: `https://www.linkedin.com/company/${a[0].toLowerCase().replace(/[^a-z0-9]+/g, "-")}/jobs/`, people: [] });
  save(d); const sy = syncLists(); console.log(`added ${a[0]}${sy.addedToCareers.length ? " (and to the daily careers scan, profile/career-sites.json)" : ""}. Add people with: person "${a[0]}" "<name>" "<role>" "<relation>" <url>, and a "search" block in the json when the careers feed is scriptable.`);
} else if (cmd === "person" && a.length >= 5) {
  const d = load(), c = d.companies.find((x) => x.name.toLowerCase() === a[0].toLowerCase());
  if (!c) { console.error("no such company on the list"); process.exit(1); }
  c.people.push({ name: a[1], role: a[2], relation: a[3], profile: a[4] });
  if (!c.ask_first) c.ask_first = a[1];
  save(d); console.log(`added ${a[1]} to ${c.name}`);
} else {
  console.log("Usage: list | sync | check [--company X] | add <company> \"<why>\" | person <company> \"<name>\" \"<role>\" \"<relation>\" <url>");
}
