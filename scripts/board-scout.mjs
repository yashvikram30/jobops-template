#!/usr/bin/env node
/**
 * JobOps board scout — the channel the pipeline was missing.
 *
 * Diagnosis that produced this file (2026-07-30): of 178 leads ever scouted, 138 came from
 * one source, HN "Who is hiring", which is overwhelmingly US-onsite. 74% of everything
 * graded D/F and geography was a factor in 58% of those. The pipeline wasn't underperforming,
 * it was pointed at a market the original author mostly can't be hired into.
 *
 * So this pulls two kinds of source HN is not:
 *   crypto — where his web3 projects live (Solana/Anchor, Solidity/Foundry, Sui/Move) and where remote-first
 *            is the industry default rather than a concession.
 *   remote — boards where "can this person actually take the job" is a structured field
 *            instead of something you discover in paragraph six of a JD.
 *
 * Every posting goes through lib/reachability.mjs before it costs a judgment pass.
 *
 *   node scripts/board-scout.mjs              # all sources, reachable only
 *   node scripts/board-scout.mjs --crypto     # crypto-native boards only
 *   node scripts/board-scout.mjs --remote     # remote-first boards only
 *   node scripts/board-scout.mjs --japan      # TokyoDev + Japan Dev (Japan, sponsorship/abroad-friendly)
 *   node scripts/board-scout.mjs --startup    # Wellfound (ex-AngelList Talent): India, Japan, remote
 *   node scripts/board-scout.mjs --eu         # Arbeitnow (Germany/EU, English-language tech jobs)
 *   node scripts/board-scout.mjs --agg        # freehire.me aggregator (~50 ATS platforms, structured country/remote facets)
 *   node scripts/board-scout.mjs --mnc        # company careers pages (Intel, PwC, Amazon, Stripe...), ~1-2 min;
 *                                             #   list in profile/career-sites.json; add --abroad for developed countries
 *   node scripts/board-scout.mjs --mnc --company Intel   # just one company from that list
 *   node scripts/board-scout.mjs --lists      # community intern/new-grad lists (speedyapply, Surya, zshah101), ~10s;
 *                                             #   writes inbox/lists-DATE.json; add --include-us to keep the USA-only files
 *   node scripts/board-scout.mjs --all        # keep geo-blocked postings too (audit)
 *   node scripts/board-scout.mjs --ignore-seen
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reachability } from "./lib/reachability.mjs";
import { matchKeywords, isExcludedStack } from "./lib/keywords.mjs";
import { ENG_HINT, NON_ENG, MID_LEVEL_TITLE } from "./lib/titles.mjs";
import { today } from "./lib/today.mjs";
import { buildDigest } from "./lib/careers-digest.mjs";
import { tlsFetch, noteRows } from "./lib/http.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INBOX = join(ROOT, "inbox");
const SEEN_FILE = join(INBOX, ".board-seen.json");

const flag = (n) => process.argv.includes(`--${n}`);
const KEEP_BLOCKED = flag("all");
const IGNORE_SEEN = flag("ignore-seen");
const ONLY = ["crypto", "remote", "japan", "startup", "eu", "agg", "mnc", "lists"].find(flag) ?? null;
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : null; };
const UA = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) JobOps/1.0" };

const MAX_AGE_DAYS = 30;

// ---------------------------------------------------------------- helpers
const strip = (s = "") =>
  String(s).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#\d+;/g, " ")
    .replace(/\s+/g, " ").trim();

const days = (d) => {
  const t = Date.parse(d);
  return Number.isNaN(t) ? null : Math.floor((Date.now() - t) / 86400000);
};

/** Minimal RSS <item> reader — these feeds are small and well-formed; no dep needed. */
function rssItems(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, block]) => {
    const tag = (t) => {
      const m = block.match(new RegExp(`<${t}(?:[^>]*)>([\\s\\S]*?)</${t}>`));
      return m ? strip(m[1].replace(/<!\[CDATA\[|\]\]>/g, "")) : "";
    };
    return { title: tag("title"), description: tag("description"), link: tag("link") || tag("guid"), pubDate: tag("pubDate") };
  });
}

async function getJSON(url) {
  const r = await tlsFetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}
async function getText(url) {
  const r = await tlsFetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.text();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Nuxt 3 ships its server-rendered data as a "devalue" flat array: every object/array holds
 * integer indices back into that same array. This resolves it and returns the first array whose
 * members look like Japan Dev job records. Reads only the page's own public HTML payload.
 */
function parseNuxtJobs(html) {
  const m = html.match(/<script type="application\/json" data-nuxt-data="nuxt-app"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return [];
  const arr = JSON.parse(m[1]);
  const memo = new Map();
  const WRAP = new Set(["ShallowReactive", "Reactive", "Ref", "ShallowRef", "EmptyShallowRef", "EmptyRef"]);
  const res = (i) => {
    if (memo.has(i)) return memo.get(i);
    const v = arr[i];
    if (v === null || typeof v !== "object") { memo.set(i, v); return v; }
    if (Array.isArray(v)) {
      if (typeof v[0] === "string" && WRAP.has(v[0])) { const r = res(v[1]); memo.set(i, r); return r; }
      const out = []; memo.set(i, out);
      for (const x of v) out.push(typeof x === "number" ? res(x) : x);
      return out;
    }
    const out = {}; memo.set(i, out);
    for (const k of Object.keys(v)) out[k] = typeof v[k] === "number" ? res(v[k]) : v[k];
    return out;
  };
  const isJob = (x) => x && typeof x === "object" && "title" in x && "company_name" in x;
  const find = (o, d = 0, seen = new Set()) => {
    if (!o || typeof o !== "object" || seen.has(o) || d > 9) return null;
    seen.add(o);
    if (Array.isArray(o) && o.length > 3 && o.every(isJob)) return o;
    for (const c of Object.values(o)) { const r = find(c, d + 1, seen); if (r) return r; }
    return null;
  };
  return find(res(0)) ?? [];
}

// JPY -> INR is only used to bucket a posting into the user's comp tiers (30+ / 20-30 / 10-20 / <10
// LPA, see profile/facts.yaml target.comp_tiers_inr_lpa). It is a rough rate, never quoted.
const JPY_TO_INR = 0.57;
const jpyToLpa = (jpy) => Math.round(((jpy * JPY_TO_INR) / 100000) * 10) / 10;

// ---------------------------------------------------------------- sources
// Each returns normalized postings. Verified reachable 2026-07-30; a source that breaks
// is reported and skipped rather than killing the run — one dead board must never cost
// you the other four.
const SOURCES = [
  {
    name: "cryptocurrencyjobs.co",
    kind: "crypto",
    async fetch() {
      const xml = await getText("https://cryptocurrencyjobs.co/index.xml");
      return rssItems(xml).map((it) => {
        const [role, company] = it.title.split(/\s+at\s+/);
        return {
          id: `ccj:${it.link}`,
          title: role ?? it.title,
          company: company ?? "",
          url: it.link,
          posted: it.pubDate,
          // The description carries the geo wording ("remotely anywhere in Europe").
          location: it.description,
          text: `${it.title} ${it.description}`,
        };
      });
    },
  },
  {
    name: "remoteok.com",
    kind: "remote",
    async fetch() {
      const rows = await getJSON("https://remoteok.com/api");
      return rows.filter((r) => r.id && r.position).map((r) => ({
        id: `rok:${r.id}`,
        title: strip(r.position),
        company: strip(r.company),
        url: r.url || r.apply_url,
        posted: r.date,
        location: r.location ?? "",
        tags: r.tags ?? [],
        text: `${r.position} ${(r.tags ?? []).join(" ")} ${strip(r.description).slice(0, 1500)} ${r.location ?? ""}`,
      }));
    },
  },
  {
    name: "remotive.com",
    kind: "remote",
    async fetch() {
      const { jobs } = await getJSON("https://remotive.com/api/remote-jobs?category=software-dev");
      return jobs.map((j) => ({
        id: `rmv:${j.id}`,
        title: j.title,
        company: j.company_name,
        url: j.url,
        posted: j.publication_date,
        // Remotive's own geo field is a comma-separated region list ("Americas, Europe,
        // Israel" / "Worldwide" / "India"), i.e. the same shape as Himalayas' structured
        // restrictions rather than prose — so it is passed as restrictions, not as text.
        location: j.candidate_required_location ?? "",
        locationRestrictions: (j.candidate_required_location ?? "")
          .split(",").map((x) => x.trim()).filter(Boolean),
        tags: j.tags ?? [],
        text: `${j.title} ${(j.tags ?? []).join(" ")} ${strip(j.description).slice(0, 1500)} ${j.candidate_required_location ?? ""}`,
      }));
    },
  },
  {
    name: "himalayas.app",
    kind: "remote",
    async fetch() {
      // The only source with structured restrictions — reachability uses them directly.
      const { jobs } = await getJSON("https://himalayas.app/jobs/api?limit=500");
      return jobs.map((j) => ({
        id: `him:${j.guid ?? j.title + j.companyName}`,
        title: j.title,
        company: j.companyName,
        url: j.applicationLink || `https://himalayas.app/companies/${j.companySlug}`,
        posted: j.pubDate ?? null,
        location: (j.locationRestrictions ?? []).join(", "),
        locationRestrictions: j.locationRestrictions,
        seniority: j.seniority ?? [],
        tags: j.categories ?? [],
        text: `${j.title} ${(j.categories ?? []).join(" ")} ${strip(j.excerpt ?? "")} ${(j.seniority ?? []).join(" ")}`,
      }));
    },
  },
  {
    name: "weworkremotely.com",
    kind: "remote",
    async fetch() {
      const xml = await getText("https://weworkremotely.com/categories/remote-programming-jobs.rss");
      return rssItems(xml).map((it) => {
        const [company, role] = it.title.split(/\s*:\s*/);
        return {
          id: `wwr:${it.link}`,
          title: role ?? it.title,
          company: company ?? "",
          url: it.link,
          posted: it.pubDate,
          location: it.description,
          text: `${it.title} ${it.description}`,
        };
      });
    },
  },

  // ------------------------------------------------------------ Japan
  // TokyoDev and Japan Dev both read from public page HTML, with the honest JobOps user-agent, and
  // both robots.txt files allow it. Japan is NOT an automatic "open" location for the user (his Japan
  // internship visa ends 25 Dec 2026): reachability opens a Japan role only on a sponsorship /
  // apply-from-abroad signal, and blocks one that needs business-level Japanese.
  {
    name: "tokyodev.com",
    kind: "japan",
    async fetch() {
      const html = await getText("https://www.tokyodev.com/jobs");
      const out = [];
      for (const sec of html.split('<li id="company_').slice(1)) {
        const slug = sec.slice(0, sec.indexOf('"'));
        const company = strip((sec.match(/alt="([^"]+?) logo"/) || [])[1] ?? slug);
        const card = /<a class="font-bold hover:text-indigo-600[^"]*" href="([^"]+)">([^<]+)<\/a>\s*<\/div>\s*<div class="[^"]*flex-wrap[^"]*">([\s\S]*?)<\/div>/g;
        for (const m of sec.matchAll(card)) {
          const tags = [...m[3].matchAll(/>([^<>]+)<\/a>/g)].map((t) => strip(t[1])).filter(Boolean);
          const pay = tags.map((t) => t.match(/¥\s*([\d.]+)\s*M/)).find(Boolean);
          out.push({
            id: `tdev:${m[1]}`,
            title: strip(m[2]),
            company,
            url: `https://www.tokyodev.com${m[1]}`,
            posted: null, // the listing carries no date; seen-tracking is what makes it "new"
            location: "Japan",
            tags,
            salaryInrLpa: pay ? jpyToLpa(Number(pay[1]) * 1e6) : null,
            text: `${strip(m[2])} ${tags.join(" · ")} Japan`,
          });
        }
      }
      return out;
    },
  },
  {
    name: "japan-dev.com",
    kind: "japan",
    async fetch() {
      // Only the ~60 newest postings are server-rendered on the landing page, which is what a
      // recurring scout wants: seen-tracking turns it into "what is new since last run".
      const html = await getText("https://japan-dev.com/jobs");
      return parseNuxtJobs(html).map((j) => {
        const level = String(j.seniority_level ?? "").replace("seniority_level_", "").replace(/_/g, " ");
        const sponsors = j.sponsors_visas === "sponsors_visas_yes";
        const noSponsor = j.sponsors_visas === "sponsors_visas_no";
        const anywhere = j.candidate_location === "candidate_location_anywhere";
        const remote = String(j.remote_level ?? "").replace("remote_level_", "").replace(/_/g, " ");
        const jp = String(j.japanese_level ?? "");
        return {
          id: `jpdev:${j.id}`,
          title: strip(j.title),
          company: j.company_name,
          url: `https://japan-dev.com/jobs/${j.company?.slug}/${j.slug}`,
          posted: j.job_post_date ?? j.published_at ?? null,
          location: `${j.location ?? ""}, Japan`,
          level,
          tags: j.skill_names ?? [],
          salaryInrLpa: j.salary_min ? jpyToLpa(j.salary_min) : null,
          text: [
            strip(j.title), (j.skill_names ?? []).join(" "), level,
            sponsors ? "visa sponsorship available" : noSponsor ? "no visa sponsorship" : "",
            anywhere ? "apply from abroad" : "candidates must be based in Japan",
            j.is_internship ? "internship" : "",
            remote ? `remote: ${remote}` : "",
            j.is_japanese_only || (jp && !/not required/i.test(jp)) ? `Business Japanese required (${jp})` : "",
            j.location ?? "", "Japan",
          ].join(" "),
        };
      });
    },
  },

  // ------------------------------------------------------------ startups
  // Wellfound (formerly AngelList Talent). the original author's notes say plain fetches were 403'd in
  // July. On 2026-10-01 the clean /role/... pages answered 200 with the page's own Next.js data.
  // robots.txt disallows only query-string variants (?role=, ?jobId=) and /search, so this uses
  // only clean role pages, one request each, a second apart, with the honest user-agent. If it
  // starts returning a bot wall the source reports "unreachable" and the run continues; the
  // browser path in /job-scout step 5 is the fallback. Never spoof a browser to get past a wall.
  {
    name: "wellfound.com",
    kind: "startup",
    async fetch() {
      const PAGES = ["software-engineer", "l/software-engineer/india", "l/software-engineer/japan", "r/software-engineer"];
      const out = [];
      let failed = 0, lastErr = "";
      for (const p of PAGES) {
        try {
          const html = await getText(`https://wellfound.com/role/${p}`);
          const nd = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
          const st = nd && JSON.parse(nd[1])?.props?.pageProps?.apolloState?.data;
          if (!st) throw new Error("no page data");
          const company = {};
          for (const [k, v] of Object.entries(st))
            if (k.startsWith("StartupResult")) for (const r of v.highlightedJobListings ?? []) company[r.__ref] = v.name;
          for (const [k, j] of Object.entries(st)) {
            if (!k.startsWith("JobListingSearchResult") || !j.title) continue;
            const places = [...new Set(j.locationNames ?? [])];
            const kind = j.remoteConfig?.kind ?? (j.remote ? "REMOTE" : "ONSITE");
            const accepted = j.acceptedRemoteLocationNames ?? [];
            const min = j.yearsExperienceMin;
            out.push({
              id: `wf:${j.id}`,
              title: strip(j.title),
              company: company[k] ?? "",
              url: `https://wellfound.com/jobs/${j.id}-${j.slug}`,
              posted: j.liveStartAt ? new Date(j.liveStartAt * 1000).toISOString() : null,
              location: `${places.join(", ")} ${String(kind).toLowerCase()}`.trim(),
              locationRestrictions: /remote/i.test(kind) && accepted.length ? accepted : undefined,
              tags: [j.primaryRoleTitle, j.jobType].filter(Boolean),
              text: `${strip(j.title)} ${j.primaryRoleTitle ?? ""} ${String(j.description ?? "").replace(/[#*_\`>\[\]]/g, " ").replace(/\s+/g, " ").slice(0, 1500)} ${min != null ? `${min}+ years experience` : ""} ${j.compensation ?? ""}`,
            });
          }
        } catch (e) { failed++; lastErr = e.message; }
        await sleep(1000);
      }
      if (failed === PAGES.length) throw new Error(lastErr || "all role pages failed");
      return out;
    },
  },

  // ------------------------------------------------------------ company careers pages
  // Big employers and product companies, read through their hiring system's own public endpoint
  // (Workday, Greenhouse, Lever, Ashby, Amazon's portal). See lib/careers.mjs for the rules and
  // profile/career-sites.json for the list. Only runs on --mnc.
  {
    name: "company careers",
    kind: "mnc",
    async fetch() {
      const { fetchCareers } = await import("./lib/careers.mjs");
      return fetchCareers({ abroad: flag("abroad"), only: arg("company") });
    },
  },

  // ------------------------------------------------------------ community intern / new-grad lists
  // Three GitHub-hosted lists read as raw data (see lib/intern-lists.mjs). Rows carry no JD, only
  // title + location + sponsorship flag, so they are `titleOnly` and skip the keyword gate. Only
  // runs on --lists: it downloads ~11MB, and scout-all lists it as its own step.
  {
    name: "intern/new-grad lists",
    kind: "lists",
    async fetch() {
      const { fetchInternLists } = await import("./lib/intern-lists.mjs");
      return fetchInternLists({ includeUs: flag("include-us") });
    },
  },

  // ------------------------------------------------------------ Europe
  {
    name: "arbeitnow.com",
    kind: "eu",
    async fetch() {
      // Public job-board API. Its documented visa_sponsorship filter measured as a no-op on
      // 2026-10-01 (315 of 326 jobs came back), so nothing here is treated as a sponsorship signal:
      // reachability decides from the posting text, and German onsite roles stay "unknown".
      const { data } = await getJSON("https://www.arbeitnow.com/api/job-board-api?visa_sponsorship=true");
      return data.map((j) => ({
        id: `arb:${j.slug}`,
        title: strip(j.title),
        company: j.company_name,
        url: j.url,
        posted: j.created_at ? new Date(j.created_at * 1000).toISOString() : null,
        // Arbeitnow aggregates Germany, Switzerland, France and the UK, so the location is used as given.
        location: `${j.location ?? ""}${j.remote ? " remote" : ""}`,
        tags: j.tags ?? [],
        text: `${strip(j.title)} ${(j.tags ?? []).join(" ")} ${strip(j.description ?? "").slice(0, 1500)}`,
      }));
    },
  },

  // ------------------------------------------------------------ aggregator
  {
    name: "freehire.me",
    kind: "agg",
    // Idea and endpoint from MadsLorentzen/ai-job-search (MIT), .agents/skills/freehire-search. A keyless JSON
    // API over ~50 applicant-tracking systems with structured facets, so "which country" and "remote" are
    // fields rather than text to guess at. Best effort, no SLA: a failure here is reported and skipped.
    // Facet names measured 2026-10-22: `countries` (lowercase ISO), `regions`, `work_mode`, `seniority`,
    // `category`; `country=IN` is silently ignored and returns every market.
    async fetch() {
      const queries = [
        "countries=in&seniority=junior",
        "countries=in&q=intern",
        "countries=in&q=fresher",
        "countries=in&category=fullstack&posted_within_days=7",
        "countries=in&category=ml_ai&seniority=junior",
        "work_mode=remote&regions=global&seniority=junior",
        "work_mode=remote&regions=global&q=intern",
        "work_mode=remote&regions=global&category=backend&posted_within_days=7",
      ];
      const seen = new Map();
      for (const q of queries) {
        const url = `https://freehire.me/api/v1/jobs/search?${q}${q.includes("posted_within_days") ? "" : "&posted_within_days=14"}&limit=50&description_format=text`;
        try {
          const { data } = await getJSON(url);
          for (const j of data ?? []) if (!seen.has(j.public_slug)) seen.set(j.public_slug, j);
        } catch (e) { console.log(`  freehire query "${q}" failed: ${e.message}`); }
      }
      // Experience floor: an aggregator carries every seniority, and Naukri-sourced rows put the range in the
      // URL slug ("...-4-to-9-years-..."). A floor of 3+ years is not a seat for a 2027 graduate.
      const floor = (j) => {
        const m = String(j.url).match(/-(\d{1,2})-to-\d{1,2}-years/) || String(j.description ?? "").slice(0, 3000).match(/\b(\d{1,2})\+?\s*(?:-\s*\d+\s*)?(?:years|yrs)\b/i);
        return m ? Number(m[1]) : 0;
      };
      return [...seen.values()].filter((j) => floor(j) < 3).map((j) => ({
        id: `fh:${j.public_slug}`,
        title: strip(j.title),
        company: j.company,
        url: String(j.url || "").replace(/[?&]utm_source=freehire\.me/, ""),
        posted: j.posted_at ?? j.created_at ?? null,
        location: `${j.location ?? ""}${j.work_mode === "remote" ? " remote" : ""}`,
        tags: j.skills ?? [],
        text: `${strip(j.title)} ${(j.skills ?? []).join(" ")} ${strip(j.description ?? "").slice(0, 1500)}`,
      }));
    },
  },
];

// ---------------------------------------------------------------- pull
// The company-careers source makes ~100+ polite requests, so it only runs on --mnc (scout-all lists it
// as its own step) and never slows the default board run.
const active = SOURCES.filter((s) => (ONLY ? s.kind.includes(ONLY) : !["mnc", "lists"].includes(s.kind)));
const all = [];
const sourceOf = new Map();
for (const s of active) {
  try {
    const rows = await s.fetch();
    for (const r of rows) {
      if (sourceOf.has(r.id)) continue;
      sourceOf.set(r.id, s);
      all.push({ ...r, source: s.name, kind: s.kind });
    }
    const hl = noteRows(s.name, rows.length);
    console.log(`${s.name.padEnd(24)} ${String(rows.length).padStart(4)} postings${hl.degraded ? `   ! DEGRADED: usual ${hl.median}, a format change or a wall` : ""}`);
  } catch (e) {
    console.log(`${s.name.padEnd(24)}  --  unreachable (${e.message}), skipped`);
  }
}
console.log(`Unique postings: ${all.length}`);

// ---------------------------------------------------------------- filter
const rejects = { stale: 0, keywords: 0, blocked: 0, nonEng: 0 };
const blockedBy = {};
// RemoteOK and WWR are general boards, so most of what they return is not an engineering
// role at all. Title-based, because a JD body mentions "engineering" even for a PM req.

const live = all.filter((j) => {
  const age = days(j.posted);
  if (age !== null && age > MAX_AGE_DAYS) { rejects.stale++; return false; }
  // A title has to look like an engineering role AND not look like a non-eng one.
  if (!ENG_HINT.test(j.title) || NON_ENG.test(j.title)) { rejects.nonEng++; return false; }

  if (isExcludedStack(`${j.title} ${j.text}`)) { rejects.excludedStack = (rejects.excludedStack ?? 0) + 1; return false; }
  const { strong, weak } = matchKeywords(j.text);
  // A list row has no JD to match against, so "no stack keyword" is absence of evidence, not a miss.
  if (!j.titleOnly && strong.length < 1 && weak.length < 2) { rejects.keywords++; return false; }

  const reach = reachability({ text: j.text, location: j.location, locationRestrictions: j.locationRestrictions });
  j._reach = reach;
  j._strong = strong;
  j._weak = weak;
  if (reach.status === "blocked" && !KEEP_BLOCKED) {
    rejects.blocked++;
    blockedBy[reach.reason] = (blockedBy[reach.reason] ?? 0) + 1;
    return false;
  }
  return true;
});

console.log(
  `After filters: ${live.length} (rejected — keyword miss ${rejects.keywords}, ` +
  `non-eng ${rejects.nonEng}, geography ${rejects.blocked}, >${MAX_AGE_DAYS}d old ${rejects.stale})`
);
if (rejects.blocked) {
  const top = Object.entries(blockedBy).sort((a, b) => b[1] - a[1]).slice(0, 5);
  console.log(`  geo walls hit: ${top.map(([r, n]) => `${r} ×${n}`).join(", ")}`);
}

// ---------------------------------------------------------------- score
// Mechanical only. The /board-scout skill does the judgment pass on top, same as YC.
const seen = existsSync(SEEN_FILE) ? JSON.parse(readFileSync(SEEN_FILE, "utf8")) : {};
const hits = [];

for (const j of live) {
  if (!IGNORE_SEEN && seen[j.id]) continue;
  let score = 0;
  const why = [];
  const { _strong: strong, _weak: weak, _reach: reach } = j;

  // stack 35
  if (j.titleOnly && !strong.length && weak.length < 2) { score += 10; why.push("stack unknown (list row, no JD; read the posting)"); }
  else if (strong.length >= 2) { score += 35; why.push(`stack: ${strong.slice(0, 4).join(", ")}`); }
  else if (strong.length === 1) { score += 25; why.push(`stack: ${strong[0]}`); }
  else { score += 15; why.push(`stack (weak): ${weak.slice(0, 3).join(", ")}`); }

  // story 25 — derived from the boundary-matched keywords, never from a fresh substring
  // regex over the body (that is how an Android role scored as a DeFi story fit).
  // the user's pitchable projects: scraping / data pipelines (ExampleApp, the scraping platform) and web3
  // (Solman, Legacy, Example Web3 Project, example-sdk, the Solana programs) and GenAI application work
  // (Example Project RAG, Nexus, example-sdk, the ExampleApp LLM checkers). GenAI is a full target tier
  // since 2026-10-05 (facts.yaml target.roles_secondary), so it earns the same story bonus as web3.
  const WEB3 = ["solidity", "smart contract", "web3", "blockchain", "defi", "evm", "solana", "sui", "onchain", "on-chain", "foundry"];
  const SCRAPE = ["web scraping", "scraping", "crawler", "data pipeline", "celery", "django", "etl"];
  const GENAI = ["llm", "genai", "generative ai", "rag", "ai agent", "agentic", "ai engineer", "langchain"];
  const genaiHit = strong.filter((k) => GENAI.includes(k));
  const web3Hit = strong.filter((k) => WEB3.includes(k));
  const scrapeHit = strong.filter((k) => SCRAPE.includes(k));
  if (scrapeHit.length) { score += 25; why.push(`story fit: ExampleApp / the scraping platform (${scrapeHit.join(", ")})`); }
  else if (web3Hit.length) { score += 22; why.push(`story fit: Solman / Legacy / Solana+Sui projects (${web3Hit.join(", ")})`); }
  else if (genaiHit.length) { score += 22; why.push(`story fit: Example Project / Nexus / example-sdk GenAI work (${genaiHit.join(", ")})`); }
  else if (weak.length >= 2) score += 10;

  // seat level — the user is a 2027 grad with ~6 months professional experience.
  const seat = `${j.title} ${j.level ?? ""}`;
  if (/new grad|graduate|entry[- ]level|junior|intern(ship)?\b|sde[- ]?(1|i)\b|associate|trainee|early career/i.test(seat)) {
    score += 15; why.push("seat at his level (new grad / intern / junior)");
  } else if (/founding|first engineer|early engineer|founding engineer/i.test(j.title)) {
    score += 8; why.push("founding-eng seat");
  } else if (/senior|staff|principal|lead|head of|director|manager|chief|architect|distinguished|vice president|\bvp\b|\bcto\b|sr\.?\b/i.test(seat)) {
    score -= 30; why.push("senior-titled (years-gated, a wall for a new grad)");
  }
  if (j.level === "mid level") { score -= 10; why.push("mid-level seat (a stretch for a new grad)"); }
  else if (MID_LEVEL_TITLE.test(j.title)) { score -= 15; why.push("level-2 title (about 2-4 years, a stretch for a new grad)"); }
  // Comp tier, when the source states pay (INR LPA equivalent; tiers in profile/facts.yaml).
  if (j.salaryInrLpa != null) {
    if (j.salaryInrLpa >= 30) { score += 6; why.push(`comp tier 1 (~${j.salaryInrLpa} LPA equiv.)`); }
    else if (j.salaryInrLpa >= 20) { score += 3; why.push(`comp tier 2 (~${j.salaryInrLpa} LPA equiv.)`); }
    else if (j.salaryInrLpa < 10 && !(j.is_internship || /\bintern(ship)?\b/i.test(j.title))) { score -= 10; why.push(`comp tier 4 (~${j.salaryInrLpa} LPA equiv.)`); }
  }
  // A stated years bar is a wall above ~2 years. Read it from the body, not just the title:
  // a "15+ years" posting graded B before this check existed (Legion, Chief Architect).
  const yrs = String(j.text ?? "").match(/\b(\d+)\+?\s*(?:-\s*\d+\s*)?years?\b[^.]{0,40}\b(experience|exp\b)/i);
  if (yrs && Number(yrs[1]) > 2) { score -= 25; why.push(`stated bar ${yrs[1]}+ years (wall for a new grad)`); }

  // practicals 15 — reachability is the whole point of this scout, so it scores
  if (reach.status === "open") { score += 12; why.push(`reachable: ${reach.reason}`); }
  else if (j.titleOnly && j.location) { score += 4; why.push("abroad, sponsorship not stated (ask before investing)"); }
  else { score += 4; why.push("location not stated (ask before investing)"); }
  // Only a genuinely crypto-native board earns this, and RemoteOK only when the posting
  // itself is crypto — it is a general board that merely carries some web3 roles.
  if (j.source === "cryptocurrencyjobs.co") { score += 3; why.push("crypto-native board"); }
  const age = days(j.posted);
  if (age !== null && age <= 7) { score += 6; why.push(`posted ${age}d ago`); }

  // A list row has a title and a place, not a JD, so it cannot honestly earn an A: the judgment pass
  // reads the posting and promotes it.
  if (j.titleOnly && score >= 80) { score = 79; why.push("capped at B: list row, no JD read yet"); }
  const grade = score >= 80 ? "A" : score >= 62 ? "B" : score >= 45 ? "C" : score >= 30 ? "D" : "F";
  hits.push({
    id: j.id, grade, score, source: j.source, kind: j.kind,
    company: j.company, title: j.title, url: j.url, posted: j.posted,
    location: j.location, reachability: reach, tags: (j.tags ?? []).slice(0, 8),
    matched: { strong, weak }, why,
  });
  seen[j.id] = new Date().toISOString();
}

hits.sort((a, b) => b.score - a.score);

// ---------------------------------------------------------------- careers digest
// Every India or remote company seat that passed the title filter, new or not, with its years bar
// and why it did or did not become a hit. Printed even when there is nothing new (the user, 2026-12-08).
if (ONLY === "mnc") {
  const digest = buildDigest(all.filter((j) => ENG_HINT.test(j.title) && !NON_ENG.test(j.title)), (j) => {
    if (isExcludedStack(`${j.title} ${j.text}`)) return { status: "excluded", reason: "excluded stack" };
    const { strong, weak } = matchKeywords(j.text);
    if (strong.length < 1 && weak.length < 2) return { status: "keyword-miss", reason: "no stack word in the body" };
    const r = reachability({ text: j.text, location: j.location });
    if (r.status === "blocked") return { status: "blocked", reason: r.reason };
    return seen[j.id] && !IGNORE_SEEN ? { status: "seen", reason: "reported on an earlier run" } : { status: "new" };
  });
  mkdirSync(INBOX, { recursive: true });
  writeFileSync(join(INBOX, `careers-digest-${today()}.json`), JSON.stringify({ pulled: today(), count: digest.length, digest }, null, 2));
  const small = digest.filter((d) => d.status !== "level-2" && (d.years == null || d.years <= 2));
  console.log(`\nCAREERS DIGEST: ${digest.length} India or remote seats, ${small.length} with no years bar above 2 (full list: inbox/careers-digest-${today()}.json)`);
  for (const d of small.slice(0, 25)) console.log(`  [${d.status}] ${d.company} | ${d.title} | ${d.location.slice(0, 30)} | ${d.reads}\n        ${d.url}`);
}

// ---------------------------------------------------------------- write
mkdirSync(INBOX, { recursive: true });
const stamp = today();
writeFileSync(SEEN_FILE, JSON.stringify(seen, null, 2));

if (!hits.length) {
  console.log("\nNo new board postings since last run.");
  process.exit(0);
}

// Company careers pages get their own channel file (their own yield line in scout-yield), and a
// second partial run on the same day (--japan, then --startup) MERGES into that day's file instead
// of overwriting it.
const out = join(INBOX, `${{ mnc: "careers", lists: "lists" }[ONLY] ?? "boards"}-${stamp}.json`);
const prior = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
const merged = [...new Map([...(prior?.hits ?? []), ...hits].map((h) => [h.id, h])).values()].sort((a, b) => b.score - a.score);
// `scanned` and `survived` are kept per source and a source's latest pull REPLACES its earlier one.
// Summing across same-day runs (the old behaviour) counted the same 858 rows two, three, four times,
// which made every "saturated or broken?" reading in scout-yield wrong. A file from before this
// change carries no per-source maps, so its totals are dropped rather than carried forward.
const countBy = (rows) => rows.reduce((m, r) => ((m[r.source] = (m[r.source] ?? 0) + 1), m), {});
const scannedNow = countBy(all), survivedNow = countBy(live);
const scannedBy = { ...(prior?.scannedBySource ?? {}) }, survivedBy = { ...(prior?.survivedBySource ?? {}) };
for (const name of Object.keys(scannedNow)) { scannedBy[name] = scannedNow[name]; survivedBy[name] = survivedNow[name] ?? 0; }
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
writeFileSync(out, JSON.stringify({
  pulled: stamp, scanned: sum(scannedBy), survived: sum(survivedBy),
  scannedBySource: scannedBy, survivedBySource: survivedBy, hits: merged,
}, null, 2));
console.log(`\nNEW: ${hits.length} postings → ${out}${prior ? ` (merged with ${prior.hits.length} already there today)` : ""}\n`);

for (const h of hits.filter((h) => "ABC".includes(h.grade)).slice(0, 20)) {
  console.log(`[${h.grade}] ${h.company || "?"} — ${h.title}`);
  console.log(`      ${h.source} · ${h.location?.slice(0, 60) || "location not stated"}`);
  console.log(`      why: ${h.why.join(" · ")}`);
  console.log(`      ${h.url}`);
}
const rest = hits.filter((h) => "DF".includes(h.grade)).length;
if (rest) console.log(`(+ ${rest} D/F postings in the JSON, not shown)`);
console.log(`\nNext: /board-scout reads ${out}, does the judgment pass, writes leads to inbox/leads.md.`);
