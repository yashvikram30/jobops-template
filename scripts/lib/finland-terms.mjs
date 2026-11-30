/**
 * finland-terms.mjs: the rotating search plan and the title triage for the Work in Finland channel (the user, 2026-11-08).
 *
 * workinfinland.com is a national job board for English-speaking professionals. Measured 2026-11-08 in his browser:
 *   - Search is `https://www.workinfinland.com/en/open-jobs/?query=TERM[&category=ict][&page=N]`, 12 cards a page, each card a
 *     title, employer, city and an apply link to tyomarkkinatori.fi (the national job market site), jobly.fi or thehub.fi.
 *   - The box matches a PHRASE inside the title, company or city: "junior" 42, "graduate" 55, "trainee" 21, "software developer"
 *     66 (ICT), but "junior developer" 1 and "intern" 693 (it matches "international"). So the plan uses single words for seat
 *     level and short phrases for the role, and never a bare "intern".
 *   - There is no seat-level filter, so entry level comes from the level words and from `triageRows` on the titles.
 *
 * Rotation: every run takes a slice of cells, stalest first (never run first), so the same words never repeat while others
 * sit unused. The log is inbox/.finland-log.json. Pure here: the CLI (scripts/finland-plan.mjs) reads and writes the log.
 */
const hash = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

/** Seat-level words. Single words, because the site matches a phrase and "junior developer" finds one job. */
export const LEVEL_TERMS = [
  "junior", "graduate", "trainee", "entry level", "entry-level", "new graduate", "internship", "thesis", "summer trainee",
  "apprentice", "associate", "early career", "student", "graduate programme", "traineeship",
];
/** Role phrases, by family. These return every level, so the titles are triaged. His lanes weigh most. */
export const ROLE_TERMS = {
  sde:       { w: 4, terms: ["sde", "sde 1", "software engineer i", "software development engineer", "application developer", "programmer"] },
  backend:   { w: 3, terms: ["backend", "software developer", "software engineer", "java developer", "api developer"] },
  fullstack: { w: 3, terms: ["full stack", "fullstack", "web developer", "react", "typescript"] },
  data:      { w: 3, terms: ["data engineer", "data platform", "python", "sql", "etl"] },
  ai:        { w: 3, terms: ["ai engineer", "machine learning", "llm", "generative ai", "ai developer"] },
  cloud:     { w: 2, terms: ["cloud engineer", "devops", "platform engineer", "site reliability", "kubernetes"] },
  js:        { w: 2, terms: ["javascript", "node", "frontend", "developer"] },
  qa:        { w: 1, terms: ["software tester", "test automation", "quality assurance"] },
};
/** Categories on the site: ICT is the main lane, the others carry software roles in deep tech and games. */
export const CATEGORIES = [{ slug: "ict", w: 6 }, { slug: "deep-tech", w: 1 }, { slug: "gaming", w: 1 }, { slug: null, w: 2 }];

export const BASE = "https://www.workinfinland.com/en/open-jobs/";
export const HARD_CAP = 12;   // queries per run: human pace in his own browser
export const LOG_RUNS = 40;

/** Every cell the plan can visit. A cell is one search: a term, its kind, and the category it is run in. */
export function allCells() {
  const cells = [];
  for (const term of LEVEL_TERMS) cells.push({ kind: "level", family: "level", term, category: null, w: 4 });
  for (const [family, f] of Object.entries(ROLE_TERMS)) for (const term of f.terms) for (const c of CATEGORIES) cells.push({ kind: "role", family, term, category: c.slug, w: f.w * c.w });
  return cells.map((c) => ({ ...c, key: `${c.kind}:${c.term}:${c.category || "-"}` }));
}

export const urlFor = ({ term, category }, page) => {
  const q = new URLSearchParams();
  q.set("query", term);
  if (category) q.set("category", category);
  if (page && page > 1) q.set("page", String(page));
  return `${BASE}?${q.toString()}`;
};

const emptyLog = () => ({ cells: {}, runs: [] });
const cleanLog = (log) => {
  const l = log && typeof log === "object" ? log : emptyLog();
  return { cells: l.cells && typeof l.cells === "object" && !Array.isArray(l.cells) ? { ...l.cells } : {}, runs: Array.isArray(l.runs) ? [...l.runs] : [] };
};

/**
 * Pick this run's queries. Roughly half are seat-level words and half are role phrases. Within a run no two queries share a
 * term or a role family more than twice, and no two look alike. Across runs the stalest cell goes first.
 *
 * @returns {{queries: object[], log: object}}  the log has this run recorded; the caller decides whether to save it.
 */
export function planRun({ log, today, n = 8 } = {}) {
  const l = cleanLog(log);
  const size = Math.max(2, Math.min(HARD_CAP, Math.floor(Number(n)) || 8));
  const wantLevel = Math.ceil(size / 2);
  const cells = allCells();
  const age = (c) => { const last = l.cells[c.key]?.last; return last ? Date.parse(`${last}T00:00:00Z`) : -Infinity; };
  // stalest first; within the same age, the heavier lanes first, then a date-seeded shuffle so ties are not the same every day
  const order = (a, b) => (age(a) - age(b)) || (b.w - a.w) || (hash(`${today}:${a.key}`) - hash(`${today}:${b.key}`));
  const chosen = [];
  const terms = new Set();
  const perFamily = {};
  const take = (pool, count) => {
    for (const c of pool.slice().sort(order)) {
      if (chosen.length >= size || count <= 0) break;
      if (terms.has(c.term)) continue;
      if ((perFamily[c.family] || 0) >= 2 && c.kind === "role") continue;
      chosen.push(c); terms.add(c.term); perFamily[c.family] = (perFamily[c.family] || 0) + 1; count--;
    }
  };
  take(cells.filter((c) => c.kind === "level"), wantLevel);
  take(cells.filter((c) => c.kind === "role"), size - chosen.length);
  if (chosen.length < size) take(cells.filter((c) => !chosen.includes(c)), size - chosen.length);   // a very small log or pool: fill from anywhere

  const queries = chosen.map((c) => ({ key: c.key, kind: c.kind, family: c.family, term: c.term, category: c.category, url: urlFor(c) }));
  const next = cleanLog(l);
  for (const q of queries) next.cells[q.key] = { last: today, n: (next.cells[q.key]?.n || 0) + 1 };
  next.runs = [...next.runs, { date: today, keys: queries.map((q) => q.key) }].slice(-LOG_RUNS);
  return { queries, log: next };
}

/** What has and has not run, for the coverage line. */
export function coverage(log, today, days = 7) {
  const l = cleanLog(log);
  const cells = allCells();
  const cut = Date.parse(`${today}T00:00:00Z`) - days * 864e5;
  const recent = cells.filter((c) => { const last = l.cells[c.key]?.last; return last && Date.parse(`${last}T00:00:00Z`) >= cut; });
  const never = cells.filter((c) => !l.cells[c.key]);
  const terms = (arr) => new Set(arr.map((c) => c.term));
  return { cells: cells.length, ran: cells.length - never.length, recent: recent.length, never: never.length, recentTerms: terms(recent).size, allTerms: terms(cells).size, runs: l.runs.length };
}

// ---------------------------------------------------------------------------
// Title triage
// ---------------------------------------------------------------------------
const SENIOR = /\b(sde[- ]?(2|3|ii|iii)|(engineer|developer) (2|3|ii|iii)|senior|sr\.?|lead|principal|staff|head of|director|manager|architect|vp|chief|expert|specialist ii|consultant)\b/i;
const OFF_LANE = /\b(sales|marketing|accountant|accounting|finance|financial|hr|recruiter|recruitment|talent|nurse|electrician|mechanic(al)?|electronics?|hardware|construction|logistics|warehouse|driver|chef|teacher|lecturer|professor|postdoc|researcher|designer|ux|customer (service|support)|helpdesk|service desk|office|legal|procurement|planner|demand planner|lead generation|business analyst|project manager|scrum master|technician|operator|asic|fpga|rf|firmware|embedded|quantum)\b/i;
const RUST = /\brust\b/i;
const ENTRY = /\b(junior|jr\.?|graduate|trainee|traineeship|internship|intern|thesis|apprentice(ship)?|entry[- ]level|new grad(uate)?|early career|student|associate|sde[- ]?(1|i)|(software |application )?(engineer|developer) (1|i)|level (1|i))\b/i;

/**
 * Judge one card from its title alone. Cheap and conservative: it drops what can never fit (senior, off lane, Rust) and
 * marks what is clearly entry level. An unmarked title like "Software Developer" is kept as `unmarked`: the session still
 * has to read the posting for years, language and work-permit text before it becomes a lead.
 */
export function titleVerdict(title) {
  const t = String(title || "").trim();
  if (!t) return { keep: false, reason: "no title" };
  if (RUST.test(t)) return { keep: false, reason: "names Rust (excluded)" };
  if (SENIOR.test(t) && !ENTRY.test(t)) return { keep: false, reason: "senior or lead seat" };
  if (OFF_LANE.test(t)) return { keep: false, reason: "not a software seat" };
  return { keep: true, level: ENTRY.test(t) ? "entry" : "unmarked", reason: ENTRY.test(t) ? "entry-level word in the title" : "level not stated: read the posting" };
}

const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const urlKey = (u) => { try { const x = new URL(u); return `${x.hostname}${x.pathname}`.replace(/\/+$/, "").toLowerCase(); } catch { return norm(u); } };

/**
 * Triage the rows read from the results pages: [{title, employer, city, href}]. Rows that appear under several terms are
 * counted once (same link, or the same title at the same employer and city). Entry-level rows sort first.
 */
export function triageRows(rows) {
  const seen = new Set();
  const keep = [], dropped = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r !== "object") continue;
    const id = r.href ? urlKey(r.href) : `${norm(r.title)}|${norm(r.employer)}|${norm(r.city)}`;
    const id2 = `${norm(r.title)}|${norm(r.employer)}|${norm(r.city)}`;
    if (seen.has(id) || seen.has(id2)) continue;
    seen.add(id); seen.add(id2);
    const v = titleVerdict(r.title);
    if (v.keep) keep.push({ ...r, level: v.level, note: v.reason }); else dropped.push({ ...r, reason: v.reason });
  }
  keep.sort((a, b) => (a.level === b.level ? 0 : a.level === "entry" ? -1 : 1));
  return { keep, dropped };
}
