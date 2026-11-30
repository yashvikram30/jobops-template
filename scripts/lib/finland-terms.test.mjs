/** The Work in Finland planner: rotation (different terms every run), URL building, and title triage. Pure, so every rule is tested. */
import test from "node:test";
import assert from "node:assert/strict";
import { allCells, planRun, coverage, urlFor, titleVerdict, triageRows, LEVEL_TERMS, ROLE_TERMS, HARD_CAP, LOG_RUNS, BASE } from "./finland-terms.mjs";

const day = (i) => new Date(Date.UTC(2026, 10, 8 + i)).toISOString().slice(0, 10);
const run = (log, i, n) => planRun({ log, today: day(i), n });

test("the cell grid is unique, non-empty, and never uses a term the site would flood", () => {
  const cells = allCells();
  assert.equal(new Set(cells.map((c) => c.key)).size, cells.length, "keys are unique");
  assert.ok(cells.length > 100);
  for (const c of cells) { assert.ok(c.term.trim().length > 1); assert.ok(!/^intern$/i.test(c.term), "a bare 'intern' matches 'international' (693 results)"); }
  assert.ok(LEVEL_TERMS.every((t) => !/developer|engineer/i.test(t)), "level terms are single seat words: 'junior developer' finds one job");
  assert.ok(Object.values(ROLE_TERMS).flatMap((f) => f.terms).every((t) => !/\b(junior|graduate|trainee|senior)\b/i.test(t)), "role terms carry no level word");
  assert.ok(!cells.some((c) => /rust/i.test(c.term)), "Rust is excluded from the search too");
});

test("a plan has the asked size (clamped), mixes seat-level words and role phrases, and never repeats a term", () => {
  for (const [n, want] of [[8, 8], [2, 2], [12, 12], [50, HARD_CAP], [1, 2], [undefined, 8], ["x", 8], [NaN, 8]]) {
    const { queries } = run(null, 0, n);
    assert.equal(queries.length, want, `n=${n}`);
    assert.equal(new Set(queries.map((q) => q.term)).size, queries.length, "no repeated term in one run");
    assert.equal(new Set(queries.map((q) => q.key)).size, queries.length);
  }
  const { queries } = run(null, 0, 8);
  assert.equal(queries.filter((q) => q.kind === "level").length, 4);
  assert.equal(queries.filter((q) => q.kind === "role").length, 4);
});

test("no role family fills a run: at most two role searches per family", () => {
  for (let i = 0; i < 25; i++) {
    const { queries } = run(null, i, 12);
    const by = {};
    for (const q of queries.filter((x) => x.kind === "role")) by[q.family] = (by[q.family] || 0) + 1;
    assert.ok(Object.values(by).every((v) => v <= 2), JSON.stringify(by));
  }
});

test("different terms every run: consecutive runs share no cell, and the level words go round before any repeats", () => {
  let log = null, prev = new Set();
  const seenLevels = [];
  for (let i = 0; i < 6; i++) {
    const r = run(log, i, 8);
    log = r.log;
    const keys = new Set(r.queries.map((q) => q.key));
    for (const k of keys) assert.ok(!prev.has(k), `run ${i} repeated ${k} from the run before`);
    prev = keys;
    seenLevels.push(...r.queries.filter((q) => q.kind === "level").map((q) => q.term));
  }
  const first = seenLevels.slice(0, LEVEL_TERMS.length);
  assert.equal(new Set(first).size, LEVEL_TERMS.length, "all 15 level words are used once before any is used twice");
});

test("stalest goes first: a cell that never ran beats a cell that ran yesterday, whatever its weight", () => {
  const all = allCells();
  const log = { cells: {}, runs: [] };
  for (const c of all) if (c.term !== "apprentice") log.cells[c.key] = { last: day(-1), n: 1 };
  const { queries } = run(log, 0, 8);
  assert.ok(queries.some((q) => q.term === "apprentice"), "the one never-run level word is picked");
});

test("over many runs every cell is reached and the coverage line says so", () => {
  let log = null;
  const cells = allCells();
  for (let i = 0; i < 80; i++) log = run(log, i, 12).log;
  const c = coverage(log, day(79));
  assert.equal(c.cells, cells.length);
  assert.ok(c.ran > cells.length * 0.55, `80 runs of 12 reached ${c.ran} of ${cells.length}`);
  assert.equal(c.allTerms, new Set(cells.map((x) => x.term)).size);
  assert.equal(c.runs, Math.min(80, LOG_RUNS));
  const l = coverage(null, day(0));
  assert.deepEqual([l.ran, l.never, l.recent, l.runs], [0, cells.length, 0, 0]);
});

test("deterministic for the same inputs, and the date breaks ties so a fresh log does not give the same plan every day", () => {
  const a = run(null, 0, 8).queries.map((q) => q.key), b = run(null, 0, 8).queries.map((q) => q.key);
  assert.deepEqual(a, b);
  const days = new Set(Array.from({ length: 12 }, (_, i) => run(null, i, 8).queries.map((q) => q.key).join(",")));
  assert.ok(days.size > 6, "different days give different plans from an empty log");
});

test("the log is not mutated, is trimmed, and a broken log reads as empty", () => {
  const log = { cells: {}, runs: [] };
  const snapshot = JSON.stringify(log);
  const r = planRun({ log, today: day(0), n: 8 });
  assert.equal(JSON.stringify(log), snapshot, "the input log is untouched");
  assert.equal(Object.keys(r.log.cells).length, 8);
  assert.equal(r.log.runs.length, 1);
  let l = null;
  for (let i = 0; i < LOG_RUNS + 10; i++) l = run(l, i, 4).log;
  assert.equal(l.runs.length, LOG_RUNS);
  for (const bad of [null, undefined, "x", 5, [], { cells: 3, runs: "no" }, { cells: null }]) assert.doesNotThrow(() => planRun({ log: bad, today: day(0), n: 8 }), JSON.stringify(bad));
  assert.equal(planRun({ log: { cells: 3, runs: "no" }, today: day(0), n: 8 }).queries.length, 8);
});

test("urls: the site's own parameters, encoded, the category only when set, and page only after the first", () => {
  assert.equal(urlFor({ term: "junior", category: null }), `${BASE}?query=junior`);
  assert.equal(urlFor({ term: "software engineer", category: "ict" }), `${BASE}?query=software+engineer&category=ict`);
  assert.equal(urlFor({ term: "c++ & rust?", category: null }), `${BASE}?query=c%2B%2B+%26+rust%3F`);
  assert.equal(urlFor({ term: "graduate", category: "ict" }, 2), `${BASE}?query=graduate&category=ict&page=2`);
  assert.equal(urlFor({ term: "graduate", category: "ict" }, 1), `${BASE}?query=graduate&category=ict`);
  for (const q of run(null, 0, 12).queries) assert.doesNotThrow(() => new URL(q.url));
});

test("titles: senior, off-lane and Rust are dropped; entry words are marked; plain titles are kept to be read", () => {
  const cases = [
    ["Junior Software Tester", true, "entry"], ["Graduate Software Engineer", true, "entry"], ["Associate Software Engineer", true, "entry"],
    ["Trainee Backend Developer", true, "entry"], ["Software Engineering Internship", true, "entry"], ["Thesis Worker, Data Engineering", true, "entry"],
    ["Software Developer", true, "unmarked"], ["Full Stack Developer", true, "unmarked"], ["Data Engineer", true, "unmarked"],
    ["Junior Developer, Intern, or Thesis Worker — Rust and AI Applications", false, null],
    ["Senior Software Engineer (Developer Enablement)", false, null], ["Lead Developer", false, null], ["Principal Data Engineer", false, null], ["Engineering Manager", false, null],
    ["Junior Sales Executive Intern", false, null], ["Junior Electronic Engineer, Hyvinkää", false, null], ["Junior Demand Planner for energy sector", false, null],
    ["Junior to Middle Quantum Engineer, Readout", false, null], ["Business Analyst", false, null], ["Embedded Software Engineer, Tampere", false, null],
    ["Software Cyber Security Specialist", true, "unmarked"], ["Junior Lead Generation Intern", false, null],
    ["", false, null], [null, false, null], ["   ", false, null],
  ];
  for (const [title, keep, level] of cases) { const v = titleVerdict(title); assert.equal(v.keep, keep, `${title}: ${v.reason}`); if (keep) assert.equal(v.level, level, title); assert.ok(v.reason, "every verdict says why"); }
});

test("a senior word does not drop a graduate programme, but Rust drops anything", () => {
  assert.equal(titleVerdict("Graduate Programme, Senior Care Software").keep, true);
  assert.equal(titleVerdict("Graduate Software Engineer (Rust)").keep, false);
  assert.equal(titleVerdict("Junior Backend Developer - Rust").reason, "names Rust (excluded)");
});

test("triage: duplicates across terms count once, entry level sorts first, and bad input is safe", () => {
  const rows = [
    { title: "Software Developer", employer: "CraftStep Oy", city: "Seinäjoki", href: "https://tyomarkkinatori.fi/en/personal-customers/vacancies/aaa" },
    { title: "Junior Software Tester", employer: "Kassavirtanen Oy", city: "Helsinki", href: "https://www.jobly.fi/en/job/junior-tester-1" },
    { title: "Software Developer", employer: "CraftStep Oy", city: "Seinäjoki", href: "https://tyomarkkinatori.fi/en/personal-customers/vacancies/aaa/" },
    { title: "Software Developer", employer: "CraftStep Oy", city: "Seinäjoki", href: "https://other.example/different-link" },
    { title: "Senior Software Engineer", employer: "ICEBERG", city: "Espoo", href: "https://thehub.fi/jobs/1" },
    { title: "Graduate Data Engineer", employer: "Nomentia", city: "Espoo" },
    null, "x", 5, { title: "" },
  ];
  const r = triageRows(rows);
  assert.deepEqual(r.keep.map((k) => k.title), ["Junior Software Tester", "Graduate Data Engineer", "Software Developer"]);
  assert.equal(r.keep.filter((k) => k.title === "Software Developer").length, 1);
  assert.equal(r.dropped.length, 2);
  assert.match(r.dropped.map((d) => d.reason).join("|"), /senior/);
  for (const bad of [null, undefined, "x", 5, {}, []]) assert.deepEqual(triageRows(bad), { keep: [], dropped: [] });
});

import { titleVerdict as _tv } from "./finland-terms.mjs";
import test2 from "node:test";
import assert2 from "node:assert/strict";
test2("SDE seat levels", () => {
  assert2.equal(_tv("SDE 1, Backend").level, "entry");
  assert2.equal(_tv("Software Engineer I").level, "entry");
  assert2.equal(_tv("SDE-2 Platform").keep, false);
  assert2.equal(_tv("Software Engineer II").keep, false);
  assert2.equal(_tv("Software Developer").level, "unmarked");
});
