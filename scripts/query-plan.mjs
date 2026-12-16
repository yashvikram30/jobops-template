#!/usr/bin/env node
/**
 * query-plan.mjs — a rotating, wide-coverage search plan for the two browser channels (X and
 * LinkedIn), so a run covers a broad slice of the market instead of the same handful of phrases.
 *
 *   node scripts/query-plan.mjs                      # 10 queries per channel, both channels
 *   node scripts/query-plan.mjs --channel x --n 12   # one channel, a different size (max 15)
 *   node scripts/query-plan.mjs --channel x --grok   # X as Grok PROMPTS (preferred), 4 prompts spanning the plan
 *   node scripts/query-plan.mjs --channel linkedin   # LinkedIn: content queries (hiring + a rotated pair + NOT filter) and generic-title Jobs-tab searches
 *   node scripts/query-plan.mjs --coverage           # what the last 7 days covered, and what never ran
 *   node scripts/query-plan.mjs --dry                # print a plan without recording it
 *
 * WHY THIS EXISTS. Both channels run on the user's real, logged-in account, and the scout skills say
 * "one search at a time, read like a human": a ban costs more than any missed lead. So breadth
 * cannot come from firing fifty queries in one burst. It comes from ROTATION: every run takes a
 * human-paced slice (10 per channel), chosen to be as different from the others as possible, and
 * the log (inbox/.query-log.json) remembers what has run so the next run starts with whatever is
 * stalest. The grid is 216 cells per channel and a run takes 10, so one full pass is about twenty
 * runs (the weights bring the primary lanes back sooner); within a single run no two queries look alike.
 *
 * THE GRID. role family (backend, full stack, AI/LLM, data/scraping infra, web3, frontend, python,
 * node/typescript, dev tools) x geography bucket (remote, India, visa/relocation, Europe, Asia,
 * Americas/Oceania) x level group (junior, India batch words, intern). Each cell rotates its own
 * wording (the role noun, the level word, the city, the intent phrase) every time it runs, so a
 * repeat visit is a different query, not the same one again.
 *
 * It prints URLs and never opens anything. The session navigates, reads, and triages as the
 * x-scout and linkedin-scout skills say; the hard rules there (never post, like, DM, connect)
 * are untouched.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { today, daysBetween, daysFromNow } from "./lib/today.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOG = join(ROOT, "inbox/.query-log.json");
const HARD_CAP = 15; // per channel per run: human pace, not a crawl
const PAIR_CAP = 40; // LinkedIn pairs: each is a page load plus a scroll to read its top 10, so the cap is lower than it looks

// w = how often a family should come up relative to the others. His primary lanes weigh more
// (backend, full stack, data/scraping infra) and GenAI is a full tier (facts.yaml), so it weighs the same.
const FAMILIES = {
  backend:   { w: 3, nouns: ["backend engineer", "backend developer", "SDE 1", "software engineer", "software developer"] },
  fullstack: { w: 3, nouns: ["full stack engineer", "full stack developer", "product engineer", "fullstack developer"] },
  ai:        { w: 3, nouns: ["AI engineer", "LLM engineer", "applied AI engineer", "GenAI developer", "agent engineer", "RAG engineer"] },
  data:      { w: 3, nouns: ["data engineer", "web scraping engineer", "data platform engineer", "platform engineer", "infrastructure engineer"] },
  web3:      { w: 2, nouns: ["solidity developer", "smart contract engineer", "solana developer", "web3 developer", "blockchain engineer"] },
  frontend:  { w: 2, nouns: ["frontend engineer", "react developer", "next.js developer", "frontend developer"] },
  python:    { w: 2, nouns: ["python developer", "django developer", "fastapi developer", "python engineer"] },
  node:      { w: 2, nouns: ["node.js developer", "typescript engineer", "javascript developer", "nodejs engineer"] },
  devtools:  { w: 1, nouns: ["developer experience engineer", "open source engineer", "sdk engineer", "developer tools engineer"] },
};

// Geography buckets. Visa/relocation and developed-country buckets weigh most: sponsorship to a
// developed country is his top priority (facts.yaml priority_order), then remote, then India.
const BUCKETS = {
  visa:     { w: 3, terms: ["visa sponsorship", "relocation", "relocation support", "we sponsor visas", "visa support", "relocation package"] },
  remote:   { w: 3, terms: ["remote", "remote worldwide", "work from anywhere", "fully remote", "remote India", "remote-first", "remote APAC", "anywhere in the world", "async team", "IST timezone"] },
  india:    { w: 4, terms: ["Bengaluru", "Bangalore", "Hyderabad", "Pune", "Gurugram", "Gurgaon", "Mumbai", "Chennai", "Noida", "Delhi NCR", "Delhi", "Kolkata", "Ahmedabad", "Kochi", "Jaipur", "Indore", "your city", "Chandigarh", "Coimbatore", "remote India", "work from home India", "India"] },
  europe:   { w: 2, terms: ["Berlin", "Munich", "London", "UK", "Amsterdam", "Netherlands", "Germany", "Ireland", "Dublin", "Zurich", "Switzerland", "Paris", "France", "Stockholm", "Sweden", "Copenhagen", "Denmark", "Helsinki", "Finland", "Lisbon", "Portugal", "Barcelona", "Spain", "Warsaw", "Poland", "Tallinn", "Estonia", "Prague", "Vienna", "Belgium"] },
  asia:     { w: 1, terms: ["Singapore", "your current city", "Japan", "Seoul", "South Korea", "Hong Kong", "Taiwan", "Kuala Lumpur", "Malaysia", "Bangkok"] },
  gulf:     { w: 2, terms: ["Dubai", "UAE", "Abu Dhabi", "Doha", "Qatar", "Riyadh", "Saudi Arabia", "Bahrain"] },
  americas: { w: 1, terms: ["Toronto", "Vancouver", "Montreal", "Waterloo", "Canada"] },
  oceania:  { w: 1, terms: ["Sydney", "Melbourne", "Australia", "New Zealand", "Auckland"] },
};

// Level words, in three groups so the grid keeps seat level honest: a 2027 graduate with about six
// months of professional work. Senior/staff words are never in a query.
const LEVELS = {
  junior: { w: 2, words: ["new grad", "junior", "entry level", "early career", "associate software engineer", "SDE 1", "SDE-1", "graduate engineer trainee", "0-2 years", "0-1 years"] },
  batch:  { w: 3, words: ["fresher", "freshers", "2027 batch", "2027 graduates", "batch of 2027", "2027 passout", "2026 passout", "off campus", "campus hiring", "SDE intern"] },
  intern: { w: 3, words: ["intern", "internship", "summer 2027", "winter 2027", "paid internship", "stipend", "6 month internship", "internship with PPO", "work from home internship", "remote internship"] },
};

// LinkedIn content search wants common words. Quoted rare titles ("solidity developer", "web scraping
// engineer", "nodejs engineer") returned "No results" on 2026-10-08, and so did any query with three
// quoted phrases that rarely sit together. So each family has short, common keywords for LinkedIn.
const LI_NOUNS = {
  backend: ["backend", "backend developer", "software engineer"],
  fullstack: ["full stack", "full stack developer", "MERN"],
  ai: ["AI engineer", "GenAI", "LLM", "machine learning"],
  data: ["data engineer", "data platform", "web scraping"],
  web3: ["web3", "blockchain", "solidity", "smart contract"],
  frontend: ["frontend", "react", "next.js"],
  python: ["python", "django", "fastapi"],
  node: ["node.js", "typescript", "javascript"],
  devtools: ["open source", "developer tools", "SDK"],
};

const X_INTENTS = [
  ["we're hiring", "we are hiring"],
  ["hiring our first", "looking to hire"],
  ["join us as", "open role"],
  ["looking for a", "we need a"],
  ["now hiring", "come build"],
];
const LI_INTENTS = ["hiring", "we're hiring", "looking for", "join our team", "open position", "now hiring"];

// LinkedIn: every pair combination gets its turn (the user, 2026-10-08: two keywords at a time; relaxed 2026-10-13, see LI_NOT). Three or
// more quoted terms returned "No results" again and again; two common ones return a page. Keywords
// live in four pools, and pairs are formed ACROSS pools (a role with a level, a role with a place, and
// so on), because two roles or two cities together is nonsense. Every pair is a cell; the planner
// rotates through the stalest, and each query is read to its top 10 results.
const LI_POOLS = {
  intent: ["hiring", "we're hiring"],
  role:   ["backend", "full stack", "AI engineer", "GenAI", "LLM", "data engineer", "python", "node.js", "react", "frontend", "web3", "solidity", "software engineer", "SDE"],
  level:  ["intern", "internship", "fresher", "2027 batch", "2027 graduates", "2027 passout", "new grad", "entry level", "junior", "stipend", "PPO", "campus hiring"],
  place:  ["Bengaluru", "Hyderabad", "Pune", "Gurugram", "Mumbai", "Chennai", "Noida", "Delhi", "Kolkata", "Ahmedabad", "Kochi", "Jaipur", "Indore", "remote", "remote India", "work from home", "work from anywhere", "visa sponsorship", "relocation", "Berlin", "Munich", "London", "Dublin", "Amsterdam", "Netherlands", "Lisbon", "Singapore", "Japan", "Dubai", "Toronto", "Sydney"],
};
// [pool A, pool B, weight]: role with level and role with place matter most for his seat.
const LI_PAIR_TYPES = [["role", "level", 3], ["role", "place", 3], ["level", "place", 2], ["intent", "role", 2], ["intent", "level", 1], ["intent", "place", 1]];

// Measured live 2026-10-13: a bare two-keyword pair with no hiring word ("backend" "Mumbai") returns
// people talking about the topic, and the same query WITH hiring intent returns hiring posts that are
// mostly US IT staffing (Irving TX, OPT / H4 EAD / C2C, 10-12+ years). NOT terms removed that cleanly
// ("hiring" "backend developer" India NOT OPT NOT H1B NOT C2C NOT W2 gave Indian posts, a fresher MCP
// role and a Mumbai intern). Four terms plus NOT worked; a nested or double OR group returned
// "No results", so no OR groups in the pair plan.
const LI_NOT = "NOT OPT NOT H1B NOT C2C NOT W2";

function liPairCells(log) {
  const out = [];
  for (const [A, B, w] of LI_PAIR_TYPES) {
    for (const a of LI_POOLS[A]) for (const b of LI_POOLS[B]) {
      const key = `linkedin3:${A}|${B}:${a}|${b}`;
      const last = log.cells[key]?.last ?? null;
      // Every content query is a hiring query: pairs without an intent word get one in front.
      const query = `${A === "intent" || B === "intent" ? "" : "hiring "}${q(a)} ${q(b)} ${LI_NOT}`.trim();
      out.push({ key, channel: "linkedin", fam: a, bkt: b, lvl: `${A}+${B}`, pairType: `${A}+${B}`, a, b, query, runs: log.cells[key]?.runs ?? 0, last,
        url: `https://www.linkedin.com/search/results/content/?keywords=${enc(query)}&datePosted=%22past-week%22&sortBy=%22date_posted%22`,
        score: (last ? Math.min(daysBetween(last, today()), 100) : 100) * w });
    }
  }
  return out;
}

// ---- LinkedIn Jobs tab, company-first no more: GENERIC titles only.
// The 2026-07-30 note ("Jobs tab keyword search does not respect the keyword") was measured on niche
// stacks (solidity). On 2026-10-13 `software engineer` + India + past week returned PayPal, HP, Amazon
// SDE-1, Qualcomm "2027 Campus Hire", Cisco, NetApp, Mastercard: real employers, 1 promoted of ~30.
// Niche stack terms still misbehave, so these are generic seat titles and the stack is read on the posting.
const LI_JOB_TITLES = {
  "software engineer": 3, "backend developer": 3, "full stack developer": 3, "SDE": 2,
  "associate software engineer": 2, "software developer": 2, "python developer": 2, "AI engineer": 3,
  "data engineer": 2, "junior developer": 2, "campus hire 2027": 3, "new grad software engineer": 2,
  "software engineer intern": 3, "node js developer": 1, "web3 developer": 1,
};
const LI_JOB_PLACES = {
  "India": { w: 4, qs: "geoId=102713980" },
  "India remote": { w: 4, qs: "geoId=102713980&f_WT=2" },
  "Bengaluru": { w: 2, qs: "location=Bengaluru" }, "Hyderabad": { w: 2, qs: "location=Hyderabad" },
  "Pune": { w: 2, qs: "location=Pune" }, "Mumbai": { w: 1, qs: "location=Mumbai" },
  "Delhi NCR": { w: 1, qs: "location=Delhi%20NCR" }, "Chennai": { w: 1, qs: "location=Chennai" },
  "Gurugram": { w: 1, qs: "location=Gurugram" }, "Noida": { w: 1, qs: "location=Noida" },
  "Worldwide remote": { w: 2, qs: "location=Worldwide&f_WT=2" },
  "Singapore": { w: 1, qs: "location=Singapore" }, "London": { w: 1, qs: "location=London" },
  "Netherlands": { w: 1, qs: "location=Netherlands" }, "Germany": { w: 1, qs: "location=Germany" },
  "Dubai": { w: 1, qs: "location=Dubai" }, "Canada": { w: 1, qs: "location=Canada" },
};
function liJobCells(log) {
  const out = [];
  for (const [title, tw] of Object.entries(LI_JOB_TITLES)) {
    for (const [place, P] of Object.entries(LI_JOB_PLACES)) {
      const key = `lijobs:${title}|${place}`;
      const last = log.cells[key]?.last ?? null;
      out.push({ key, channel: "linkedin-jobs", fam: title, bkt: place, title, place, runs: log.cells[key]?.runs ?? 0, last,
        url: `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(title)}&${P.qs}&f_TPR=r86400&sortBy=DD`, // past 24 hours (the user, 2026-11-03): a day-one application beats a day-ten one
        score: (last ? Math.min(daysBetween(last, today()), 100) : 100) * tw * P.w });
    }
  }
  return out;
}

const q = (s) => `"${s}"`;
const enc = encodeURIComponent;
const hash = (s) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);

function loadLog() {
  try { return existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : { cells: {} }; }
  catch { return { cells: {} }; }
}

/** Every cell of the grid for one channel, wording chosen by how many times it has already run. */
function cellsFor(channel, log) {
  const out = [];
  for (const [fam, F] of Object.entries(FAMILIES)) {
    for (const [bkt, B] of Object.entries(BUCKETS)) {
      for (const [lvl, L] of Object.entries(LEVELS)) {
        const key = `${channel}:${fam}:${bkt}:${lvl}`;
        const runs = log.cells[key]?.runs ?? 0;
        const pick = (arr) => arr[(runs + hash(key)) % arr.length];
        const noun = channel === "linkedin" ? LI_NOUNS[fam][(runs + hash(key)) % LI_NOUNS[fam].length] : pick(F.nouns), word = pick(L.words), term = pick(B.terms);
        let query, url;
        if (channel === "x") {
          const intent = X_INTENTS[(runs + hash(key)) % X_INTENTS.length];
          // X ANDs every group, so every extra required group shrinks the result set fast: four of
          // them returned "No results" three runs in a row on 2026-10-08 (and the first "fix", still
          // four groups of three alternatives each, did too). What returned posts that day was intent
          // AND a role group AND one more group. So: intent, three role nouns, and ONE combined
          // group of level words and place terms. The cell still rotates through all of them over
          // runs; the fit gate in triage does the narrowing, not the query.
          const three = (arr) => [0, 1, 2].map((k) => arr[(runs + hash(key) + k) % arr.length]);
          const orq = (arr) => `(${arr.map(q).join(" OR ")})`;
          const third = [...three(L.words).slice(0, 2), ...three(B.terms).slice(0, 2)];
          query = `${orq(intent)} ${orq(three(F.nouns))} ${orq(third)} ` +
            `-"DM me" -"comment interested" -is:retweet -filter:replies`;
          url = `https://x.com/search?q=${enc(query)}&f=live`;
        } else {
          const intent = LI_INTENTS[(runs + hash(key)) % LI_INTENTS.length];
          // LinkedIn also ANDs everything: "No results" for intent + role + level + place on
          // 2026-10-08. So three terms only: intent, role, and EITHER the level word OR the place,
          // alternating each time this cell runs so both get explored over visits.
          const lin = LI_NOUNS[fam][(runs + hash(key)) % LI_NOUNS[fam].length];
          query = `${q(intent)} ${q(lin)} ${((runs + hash(key)) % 2 === 0) ? q(word) : q(term)}`;
          url = `https://www.linkedin.com/search/results/content/?keywords=${enc(query)}` +
            `&datePosted=%22past-week%22&sortBy=%22date_posted%22`;
        }
        const last = log.cells[key]?.last ?? null;
        out.push({ key, channel, fam, bkt, lvl, noun, word, term, query, url, runs, last,
          // never run = 100 days stale; otherwise days since. Weighted by how much the cell matters.
          score: (last ? Math.min(daysBetween(last, today()), 100) : 100) * F.w * B.w * L.w });
      }
    }
  }
  return out;
}

/** Greedy pick: highest score first, then penalise whatever the pick shares with what is already
 *  chosen, so one run spans families, places and levels instead of ten near-duplicates. */
/** Same greedy idea for keyword pairs: avoid repeating a keyword or a pair type within one run. */
function pickPairs(cells, n) {
  const chosen = [];
  const pool = cells.map((c) => ({ ...c, eff: c.score }));
  while (chosen.length < n && pool.length) {
    pool.sort((x, y) => y.eff - x.eff || hash(x.key) - hash(y.key));
    const best = pool.shift();
    chosen.push(best);
    for (const c of pool) {
      if (c.a === best.a || c.b === best.a || c.a === best.b || c.b === best.b) c.eff *= 0.45;
      if (c.pairType === best.pairType) c.eff *= 0.85;
    }
  }
  return chosen;
}

function pick(cells, n) {
  const chosen = [];
  const pool = cells.map((c) => ({ ...c, eff: c.score }));
  while (chosen.length < n && pool.length) {
    pool.sort((a, b) => b.eff - a.eff || hash(a.key) - hash(b.key));
    const best = pool.shift();
    chosen.push(best);
    for (const c of pool) {
      if (c.fam === best.fam) c.eff *= 0.45;
      if (c.bkt === best.bkt) c.eff *= 0.6;
      if (c.lvl === best.lvl) c.eff *= 0.8;
    }
  }
  return chosen;
}

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const val = (name, d) => { const i = args.indexOf(name); return i > -1 ? args[i + 1] : d; };
const channels = val("--channel", "both") === "both" ? ["x", "linkedin"] : [val("--channel")];
const nArg = val("--n", null);
// X (Grok prompts) and legacy plans: 10 by default, 15 at most. LinkedIn pairs: 20 by default, 40 at most.
const JOBS_N = Number(val("--jobs", 6));
const nFor = (ch) => nArg === null ? (ch === "linkedin" ? 20 : 10) : Number(nArg);
for (const ch of channels) {
  const n = nFor(ch), cap = ch === "linkedin" ? PAIR_CAP : HARD_CAP;
  if (!(n >= 1) || n > cap) { console.error(`--n must be 1 to ${cap} for ${ch}: this runs on his real account, at human pace.`); process.exit(2); }
}
for (const c of channels) if (!["x", "linkedin"].includes(c)) { console.error(`unknown channel "${c}" (x | linkedin | both)`); process.exit(2); }

const log = loadLog();

if (flag("--coverage")) {
  for (const ch of channels) {
    if (ch === "linkedin") {
      const cells = liPairCells(log), ran = cells.filter((c) => c.last), week = ran.filter((c) => daysBetween(c.last, today()) <= 7);
      console.log(`\nLINKEDIN (rotated keyword pairs, each with the hiring word and a NOT filter): ${cells.length} pairs, ${ran.length} run at least once, ${week.length} in the last 7 days, ${cells.length - ran.length} never run`);
      const m = {};
      for (const c of cells) { m[c.pairType] ??= { all: 0, week: 0 }; m[c.pairType].all++; if (c.last && daysBetween(c.last, today()) <= 7) m[c.pairType].week++; }
      console.log("  by pair type (last 7d / pairs):  " + Object.entries(m).map(([k, v]) => `${k} ${v.week}/${v.all}`).join("  "));
      continue;
    }
    const cells = cellsFor(ch, log);
    const ran = cells.filter((c) => c.last);
    const week = ran.filter((c) => daysBetween(c.last, today()) <= 7);
    console.log(`\n${ch.toUpperCase()}: ${cells.length} cells in the grid, ${ran.length} run at least once, ${week.length} in the last 7 days, ${cells.length - ran.length} never run`);
    const by = (field) => {
      const m = {};
      for (const c of cells) { m[c[field]] ??= { all: 0, week: 0 }; m[c[field]].all++; if (c.last && daysBetween(c.last, today()) <= 7) m[c[field]].week++; }
      return Object.entries(m).map(([k, v]) => `${k} ${v.week}/${v.all}`).join("  ");
    };
    console.log(`  by family (last 7d / cells):  ${by("fam")}`);
    console.log(`  by place:                     ${by("bkt")}`);
    console.log(`  by level:                     ${by("lvl")}`);
  }
  process.exit(0);
}

/**
 * What each geography bucket means in a Grok prompt. Grok runs its own X searches, so it can take a
 * full brief, and a brief that says what to exclude and what a good row looks like is what moves its
 * precision (measured 2026-10-04: 5 of 5 real, 1 of 5 fit). The walls are stated per bucket because
 * "remote" alone returns US-only and Americas-only posts he cannot take.
 */
const BUCKET_BRIEF = {
  india:    { where: (t) => `in India or open to India-based candidates (${t}); onsite, hybrid or remote all count`, exclude: "" },
  remote:   { where: (t) => `fully remote AND explicitly open to candidates in India, APAC or worldwide (${t}); "remote" with no region also counts`, exclude: "Exclude remote roles restricted to the US, Americas, Canada or EU/UK time zones." },
  visa:     { where: (t) => `outside India where the post itself offers visa sponsorship or relocation (${t})`, exclude: "Exclude posts that require existing work authorization or citizenship, and anything that says no sponsorship." },
  europe:   { where: (t) => `in Europe (${t}), onsite or hybrid, where sponsorship or relocation is stated or the post accepts international applicants`, exclude: "Exclude posts that require an EU/EEA work permit or fluent local-language skills." },
  asia:     { where: (t) => `in Asia-Pacific (${t}) where sponsorship or relocation is stated or the post accepts applicants from abroad`, exclude: "Exclude roles that need fluent Japanese, Korean or Chinese." },
  gulf:     { where: (t) => `in the Gulf (${t}), where employers usually sponsor visas`, exclude: "" },
  americas: { where: (t) => `in Canada (${t}) where sponsorship, a work permit route or relocation is stated`, exclude: "Exclude US-only postings and anything requiring Canadian citizenship or PR." },
  oceania:  { where: (t) => `in Australia or New Zealand (${t}) where sponsorship or relocation is stated`, exclude: "Exclude roles requiring citizenship, PR or security clearance." },
};

/**
 * Grok prompts, five per run: India intern, India full-time / new grad, remote, and the two stalest
 * of the abroad buckets. Grok is not AND-limited like raw X search, so each prompt carries the WHOLE
 * place list for its bucket and every role family (the plan's families first, with more nouns), and
 * the rotation shows up in which families lead, which places come first and which abroad buckets run.
 * Five prompts is about five minutes on his account, inside the 15-a-run cap.
 */
function grokPrompts(plan) {
  const since = daysFromNow(-7);
  const uniq = (xs) => [...new Set(xs)];
  const planFams = uniq(plan.map((c) => c.fam));
  const allFams = [...planFams, ...Object.keys(FAMILIES).filter((f) => !planFams.includes(f))];
  const roles = allFams.map((f, i) => FAMILIES[f].nouns.slice(0, i < planFams.length ? 3 : 1).join("; ")).join("; ");
  const rotated = (arr, key, n) => { const o = hash(key + today()) % arr.length; return [...arr.slice(o), ...arr.slice(0, o)].slice(0, n); };

  const INTERN = LEVELS.intern.words.slice(0, 7).join("; ");
  const FULL = [...LEVELS.junior.words.slice(0, 5), ...LEVELS.batch.words.slice(0, 5)].join("; ");
  const ANY = `${LEVELS.junior.words.slice(0, 3).join("; ")}; ${LEVELS.batch.words.slice(0, 3).join("; ")}; ${LEVELS.intern.words.slice(0, 2).join("; ")}`;

  // Which prompts run: India twice and remote always, then the two stalest abroad buckets in the plan.
  const abroad = {};
  for (const c of plan) if (!["india", "remote"].includes(c.bkt)) abroad[c.bkt] = (abroad[c.bkt] ?? 0) + c.score;
  const extra = Object.entries(abroad).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k]) => k);
  const jobs = [
    { bkt: "india", kind: "intern", level: INTERN, label: "India internships" },
    { bkt: "india", kind: "full-time", level: FULL, label: "India full-time / new grad" },
    { bkt: "remote", kind: "any", level: ANY, label: "remote" },
    ...extra.map((k) => ({ bkt: k, kind: "any", level: ANY, label: k })),
  ];

  return jobs.map((j) => {
    const brief = BUCKET_BRIEF[j.bkt];
    const places = rotated(BUCKETS[j.bkt].terms, j.bkt + j.kind, ["india", "remote"].includes(j.bkt) ? 30 : 14).join(", ");
    const seat = j.kind === "intern"
      ? "Level: internships only (paid or stipend; remote, hybrid or onsite). Words that signal it: " + j.level + "."
      : "Level: junior, new grad, fresher or intern. Words that signal it: " + j.level + ".";
    const text =
      `Find real, current hiring posts on X. Search posts published since ${since}, newest first, where a founder, hiring manager, recruiter or engineer says THEIR OWN company is hiring. ` +
      `A company posting its own open role from its own account counts, so do not drop it as an aggregator.\n` +
      `Roles (any of): ${roles}.\n` +
      `${seat} Exclude senior, staff, lead, principal, and anything asking 3+ years of experience.\n` +
      `Place: ${brief.where(places)}. ${brief.exclude}\n` +
      `Also exclude: engagement bait ("DM me", "comment interested", "repost"), job-aggregator and recruiting-agency accounts, reposts of someone else's posting, and any role that names Rust.\n` +
      `Output a numbered list, at most 15, one line each in exactly this form:\n` +
      `@handle | company | role | location or remote scope | posted YYYY-MM-DD | level or years asked | how to apply (email, form link or DM) | https://x.com/<handle>/status/<id>\n` +
      `Rules: include only posts you actually retrieved, each with its real status URL. Never guess or invent a handle, date or link. ` +
      `If fewer than 15 qualify, return fewer and say how many posts you screened.`;
    return { bkt: j.bkt, label: j.label, cells: plan.filter((c) => c.bkt === j.bkt), text };
  });
}

const date = today();
for (const ch of channels) {
  const n = nFor(ch);
  if (ch === "linkedin") {
    const plan = pickPairs(liPairCells(log), n);
    const types = new Set(plan.map((c) => c.pairType));
    console.log(`\nLINKEDIN keyword pairs: ${plan.length} queries, each a rotated keyword pair plus the hiring word and a NOT filter against US staffing, covering ${types.size} pair types (${[...types].join(", ")})`);
    console.log("For EACH query: load it, wait 5s, scroll down 3 times (8 ticks each, 2s apart) until 10 posts have rendered, then read the TOP 10. One query at a time, never in parallel.\n");
    plan.forEach((c, i) => {
      console.log(`${String(i + 1).padStart(2)}. [${c.pairType}]  ${c.query}${c.last ? `  (last ran ${c.last})` : "  (never run)"}`);
      console.log(`    ${c.url}`);
      if (!flag("--dry")) log.cells[c.key] = { runs: (c.runs ?? 0) + 1, last: date, channel: ch };
    });
    if (!flag("--no-jobs") && JOBS_N > 0) {
      // Standing search (the user, 2026-12-16): "Software Engineer", on-site, remote and hybrid together (no f_WT filter), past 24 hours, every run.
      const standing = { key: "lijobs:STANDING software engineer|India all work types", title: "software engineer", place: "India, on-site or remote or hybrid",
        url: "https://www.linkedin.com/jobs/search/?keywords=software%20engineer&geoId=102713980&f_TPR=r86400&sortBy=DD" };
      standing.last = log.cells[standing.key]?.last ?? null;
      standing.runs = log.cells[standing.key]?.runs ?? 0;
      const jobs = [standing, ...pick(liJobCells(log), Math.min(JOBS_N, 15))];
      console.log(`\nLINKEDIN Jobs tab: ${jobs.length} generic-title searches (India, remote, metros), past week, newest first`);
      console.log("Load the URL, wait 5s, read with get_page_text (the list renders ~25 cards with 'Posted X ago'); skip Senior/Staff/II+ titles, dedupe by company+title, open a card only when the title and place fit. Never Easy Apply, Save, Follow or alert.\n");
      jobs.forEach((c, i) => {
        console.log(`${String(i + 1).padStart(2)}. [jobs]  ${c.title}  in  ${c.place}${c.last ? `  (last ran ${c.last})` : "  (never run)"}`);
        console.log(`    ${c.url}`);
        if (!flag("--dry")) log.cells[c.key] = { runs: (c.runs ?? 0) + 1, last: date, channel: "linkedin-jobs" };
      });
    }
    continue;
  }
  const allCells = cellsFor(ch, log);
  const plan = pick(allCells, n);
  // Grok mode: his two priorities must be in every run, whatever the staleness scores say.
  if (ch === "x" && flag("--grok")) {
    const MUST = ["india", "remote"];
    for (const must of MUST) {
      if (plan.some((c) => c.bkt === must)) continue;
      const best = allCells.filter((c) => c.bkt === must).sort((a, b) => b.score - a.score)[0];
      // Replace the lowest-scoring cell that is not itself a must-have bucket, so the two never overwrite each other.
      let slot = -1;
      for (let i = plan.length - 1; i >= 0; i--) if (!MUST.includes(plan[i].bkt)) { slot = i; break; }
      if (best && slot >= 0) plan[slot] = best;
    }
  }
  const fams = new Set(plan.map((c) => c.fam)), bkts = new Set(plan.map((c) => c.bkt));
  if (ch === "x" && flag("--grok")) {
    const prompts = grokPrompts(plan);
    console.log(`\nX as GROK prompts: ${prompts.length} prompts covering ${new Set(plan.map((c) => c.fam)).size} role families and ${new Set(plan.map((c) => c.bkt)).size} places`);
    console.log("Paste ONE prompt into x.com/i/grok, wait for it (about a minute), read it, then the next. Every row is a hypothesis: open each status link before it becomes a lead.\n");
    prompts.forEach((pr, i) => {
      console.log(`${i + 1}. [${pr.label}]`);
      console.log(`   ${pr.text}\n`);
    });
    if (!flag("--dry")) for (const c of plan) log.cells[c.key] = { runs: (c.runs ?? 0) + 1, last: date, channel: ch };
    continue;
  }
  console.log(`\n${ch.toUpperCase()} plan, ${plan.length} queries covering ${fams.size} role families and ${bkts.size} places (${[...fams].join(", ")} | ${[...bkts].join(", ")})`);
  console.log("Run them ONE AT A TIME, in order, reading each before the next (human pace, never in parallel).\n");
  plan.forEach((c, i) => {
    console.log(`${String(i + 1).padStart(2)}. [${c.fam} / ${c.bkt} / ${c.lvl}]  ${c.noun} + ${c.word} + ${c.term}${c.last ? `  (last ran ${c.last})` : "  (never run)"}`);
    console.log(`    ${c.url}`);
    if (!flag("--dry")) log.cells[c.key] = { runs: (c.runs ?? 0) + 1, last: date, channel: ch };
  });
}
if (!flag("--dry")) {
  writeFileSync(LOG, JSON.stringify(log, null, 1));
  console.log(`\nRecorded in inbox/.query-log.json. Next run starts with whatever is stalest; --coverage shows the grid.`);
}
