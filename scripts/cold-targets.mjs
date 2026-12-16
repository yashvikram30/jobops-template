#!/usr/bin/env node
/**
 * cold-targets: the target picker for the cold segment (`/cold-outreach`).
 *
 * The cold segment is direct cold email and cold LinkedIn to a named person at a startup, with a
 * real artifact in every message (profile/cold-methods.md). It does not need an open job, so the
 * pool is wider than the lead pile: recent funding signals, the YC grid, HN hiring posts, board
 * hits. What it must exclude is anything already in flight, so nobody is contacted twice.
 *
 *   node scripts/cold-targets.mjs [--limit 12] [--json] [--days 14]
 *
 * Reads `lib/state.mjs` for the join (never re-parse leads.md or tracker.md here) and the latest
 * scout JSON for the rest. Writes nothing. It ranks; a human picks.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { segmentEnabled } from "./lib/segments.mjs";
import { loadState, loadLeads, canon, ROOT, TODAY } from "./lib/state.mjs";

if (!segmentEnabled("cold")) { console.log("cold segment is CLOSED (the user, 2026-12-04). Set `cold: true` in profile/segments.yaml only when he asks to turn it on."); process.exit(0); }
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i === -1 ? d : argv[i + 1]; };
const LIMIT = Number(flag("limit", 12));
const DAYS = Number(flag("days", 14));
const JSON_OUT = argv.includes("--json");

const { companies } = loadState();
const inFlight = (name) => {
  const c = companies.get(canon(name));
  return !!(c && (c.tracker.length || c.folder));
};

// Companies already on the cold list (inbox/cold.md, one `- **Company**` or table row each).
const coldKeys = new Set();
const coldFile = join(ROOT, "inbox/cold.md");
if (existsSync(coldFile)) {
  for (const m of readFileSync(coldFile, "utf8").matchAll(/^\|\s*([^|\n]+?)\s*\|/gm)) coldKeys.add(canon(m[1]));
  for (const m of readFileSync(coldFile, "utf8").matchAll(/^- \*\*(.+?)\*\*/gm)) coldKeys.add(canon(m[1]));
}

const newest = (prefix) => {
  const f = readdirSync(join(ROOT, "inbox")).filter((n) => n.startsWith(prefix) && n.endsWith(".json")).sort().pop();
  return f ? JSON.parse(readFileSync(join(ROOT, "inbox", f), "utf8")) : null;
};

const pool = new Map(); // canon -> candidate
// Funding feeds sometimes name a headline, not a company ("Deeptech Funding Zooms 2.8X YoY ...").
const looksLikeCompany = (n) =>
  n.trim().split(/\s+/).length <= 3 && !/[;:$%]/.test(n) &&
  !/\b(nets|raises?|bags|funding|opportunity|costs?|startups?|zooms|mn|q[1-4]|saas companies|women|india[’']s)\b/i.test(n);

const add = (name, patch) => {
  if (!name || !looksLikeCompany(name)) return;
  const k = canon(name);
  if (!k || inFlight(name) || coldKeys.has(k)) return;
  const cur = pool.get(k) || { company: name, sources: [], score: 0, why: [], site: "", person: "", stage: "", links: [] };
  cur.sources.push(patch.source);
  cur.score += patch.score;
  if (patch.why) cur.why.push(patch.why);
  cur.site ||= patch.site || "";
  cur.person ||= patch.person || "";
  cur.stage ||= patch.stage || "";
  if (patch.link) cur.links.push(patch.link);
  pool.set(k, cur);
};
const gradeBase = { A: 30, B: 20, C: 10 };

// 1. Funding signals: a company that just raised is hiring before a posting exists.
const cutoff = Date.now() - DAYS * 86400000;
for (const s of loadLeads("inbox/signals.md")) {
  if (s.box !== " " || !gradeBase[s.grade]) continue;
  const d = s.why && /(\d{1,2} \w{3} \d{4})/.exec(readFileSync(coldFile.replace("cold.md", "signals.md"), "utf8").split("\n")[s.line] || "");
  if (d && new Date(d[1]).getTime() < cutoff) continue;
  add(s.name, { source: "funding signal", score: gradeBase[s.grade], why: s.why, link: s.link });
}

// 2. YC grid: small teams with a named hiring manager are the best cold targets.
const yc = newest("yc-");
for (const h of yc?.hits || []) {
  if (!gradeBase[h.grade]) continue;
  const small = h.teamSize && h.teamSize <= 60;
  add(h.company, {
    source: "YC", score: gradeBase[h.grade] + (small ? 10 : 0) + (h.hiringManager ? 10 : 0),
    why: `${h.oneLiner || ""} (${h.batch || "YC"}, team ${h.teamSize ?? "?"})`, site: h.website,
    person: h.hiringManager?.name || h.hiringManager || "", stage: h.stage, link: h.companyUrl,
  });
}

// 3. HN hiring posts and job stories: a founder or engineer wrote it themselves.
for (const f of ["hnjobs-", "hn-"]) {
  const d = newest(f);
  for (const h of d?.hits || []) {
    const name = h.company || (h.firstLine || "").split("|")[0].trim().slice(0, 40);
    if (!name || !gradeBase[h.grade || "C"]) continue;
    add(name, { source: "HN", score: (gradeBase[h.grade || "C"] || 10) - 5, why: (h.firstLine || h.title || "").slice(0, 110), link: h.jobUrl || h.url || h.hnUrl });
  }
}

// Merge near-duplicate names ("Hue" and "Hue.AI"): one company, one contact.
const keys = [...pool.keys()].sort((a, b) => a.length - b.length);
for (const k of keys) {
  const hit = keys.find((o) => o !== k && pool.has(o) && pool.has(k) && k.startsWith(o) && k.length - o.length <= 3);
  if (hit) {
    const a = pool.get(hit), b = pool.get(k);
    a.sources.push(...b.sources); a.score += b.score; a.why.push(...b.why); a.links.push(...b.links);
    pool.delete(k);
  }
}

const ranked = [...pool.values()]
  .map((c) => ({ ...c, score: c.score + (c.sources.length > 1 ? 10 : 0) }))
  .sort((a, b) => b.score - a.score)
  .slice(0, LIMIT);

if (JSON_OUT) { console.log(JSON.stringify(ranked, null, 1)); process.exit(0); }

console.log(`COLD TARGETS ${TODAY()}: ${ranked.length} of ${pool.size} candidates (in-flight and already-listed companies excluded)\n`);
ranked.forEach((c, i) => {
  console.log(`${String(i + 1).padStart(2)}. ${c.company}  [score ${c.score}; ${[...new Set(c.sources)].join(" + ")}]`);
  if (c.why.length) console.log(`    why:    ${c.why[0].slice(0, 140)}`);
  if (c.site) console.log(`    site:   ${c.site}`);
  console.log(`    person: ${c.person || "not known yet: find the founder or the engineering lead (profile/cold-methods.md, step 2)"}`);
  if (c.links[0]) console.log(`    source: ${c.links[0]}`);
});
console.log(`\nNext: pick at most 3, then follow .claude/skills/cold-outreach/SKILL.md. Nothing here is sent or marked.`);
