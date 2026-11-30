#!/usr/bin/env node
/**
 * rank-leads: one ranked shortlist of what to work today, so the A/B pipeline step knows where to spend effort.
 *
 *   node scripts/rank-leads.mjs [--top 5] [--date YYYY-MM-DD] [--json]
 *
 * Idea from `/rank` in MadsLorentzen/ai-job-search (MIT): scraping finds and dedupes, applying goes deep on one,
 * and the step in between is a cheap, honest triage. Ours is deterministic and reads only what is already on disk:
 *
 *   candidates  today's scout files (boards, careers, lists, yc, hnjobs) graded A or B, plus the undecided A/B
 *               leads already in leads.md; minus any company with a tracker row, a finished folder, or a pass
 *   score       grade (A 60, B 40), a deadline that is close (closes within 3/7/14 days), freshness, a warm path
 *               (a row for the company in inbox/referrals.md or network.md), a visa-sponsoring or India seat,
 *               an internship at or above the stipend floor, work already started (a dossier on disk)
 *   vetoes      a closed deadline, a 3+ years ask, an excluded stack (Rust), a company the user already passed on
 *
 * It is triage, not a grade: the judgment pass and /tech-read stay authoritative. Writes inbox/rank-DATE.json.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, TODAY, loadState, canon } from "./lib/state.mjs";
import { isExcludedStack } from "./lib/keywords.mjs";

const argv = process.argv.slice(2);
const val = (n, d) => { const i = argv.indexOf(`--${n}`); return i === -1 ? d : argv[i + 1]; };
const TOP = Number(val("top", 5));
const DATE = val("date", TODAY());
const read = (rel) => (existsSync(join(ROOT, rel)) ? readFileSync(join(ROOT, rel), "utf8") : "");
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

const st = loadState();
const warmText = `${read("inbox/referrals.md")}\n${read("inbox/network.md")}`.toLowerCase();
const warm = (name) => name.length > 2 && warmText.includes(name.toLowerCase());

// ---- candidates
const cands = new Map();
const add = (c) => {
  const key = canon(c.company);
  if (!key) return;
  const prev = cands.get(key);
  if (!prev || c.base > prev.base) cands.set(key, { ...c, key });
};

for (const f of readdirSync(join(ROOT, "inbox")).filter((n) => new RegExp(`^(boards|careers|lists|yc|hnjobs)-${DATE}\\.json$`).test(n))) {
  let data; try { data = JSON.parse(readFileSync(join(ROOT, "inbox", f), "utf8")); } catch { continue; }
  for (const r of data.hits ?? data.leads ?? data.rows ?? []) {
    if (!["A", "B"].includes(r.grade)) continue;
    add({
      company: r.company, role: r.title, grade: r.grade, base: r.score ?? 0, source: f.split("-")[0],
      url: r.url || r.jobUrl || r.hnUrl || "", posted: (r.posted || r.hnPosted || r.createdAt || "").toString().slice(0, 10),
      location: r.location || "", text: `${r.title} ${(r.why || []).join?.(" ") ?? ""} ${r.visa ?? ""} ${r.salaryRange ?? ""}`,
      reach: r.reachability?.status,
    });
  }
}
for (const c of st.companies.values()) {
  const l = c.leads.find((x) => x.box === " ");
  if (l && ["A", "B"].includes(l.grade) && c.group === "pile") {
    add({ company: c.display, role: l.role, grade: l.grade, base: 0, source: "leads.md", url: l.link, posted: l.posted || "", closes: l.closes, location: "", text: `${l.role} ${l.why}` });
  }
}

// ---- score
const out = [];
for (const c of cands.values()) {
  const co = st.companies.get(c.key);
  const why = [];
  let score = 0, veto = null;
  if (co && (co.tracker.length || co.status === "skipped" || co.leads.some((l) => ["x", "d"].includes(l.box)))) continue; // already handled
  if (co && co.folder && (co.folder.has.resume || co.folder.has.outreach || co.folder.has.pack)) continue; // already worked
  score += c.grade === "A" ? 60 : 40; why.push(`grade ${c.grade}`);
  const closes = c.closes || co?.closes;
  if (closes) {
    const left = daysBetween(DATE, closes);
    if (left < 0) veto = `closed ${closes}`;
    else if (left <= 3) { score += 25; why.push(`closes in ${left}d`); }
    else if (left <= 7) { score += 18; why.push(`closes in ${left}d`); }
    else if (left <= 14) { score += 8; why.push(`closes in ${left}d`); }
  }
  if (c.posted) {
    const age = daysBetween(c.posted, DATE);
    if (age <= 3) { score += 10; why.push("fresh (3d)"); } else if (age <= 7) { score += 5; why.push("fresh (7d)"); } else if (age > 30) { score -= 10; why.push("older than 30d"); }
  }
  if (warm(c.company)) { score += 15; why.push("warm path on file"); }
  if (/will sponsor|visa sponsor|sponsorship/i.test(`${c.text} ${c.location}`)) { score += 8; why.push("sponsors a visa"); }
  if (/india|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|gurugram|noida|chennai|remote/i.test(c.location)) { score += 5; why.push("India or remote seat"); }
  if (co?.folder?.has?.dossier) { score += 5; why.push("dossier already on disk"); }
  if (c.reach === "open") { score += 4; why.push("reachability open"); }
  if (/\b(senior|staff|principal|lead|sr\.?)\b/i.test(c.role) && !/new grad|graduate|intern|junior/i.test(c.role)) veto = "senior seat";
  if (/\b([3-9]|1\d)\+?\s*(?:-\s*\d+\s*)?(?:years|yrs)\b/i.test(c.text)) veto = veto || "3+ years asked";
  if (isExcludedStack(`${c.role} ${c.text}`)) veto = "names Rust";
  out.push({ company: c.company, role: c.role, grade: c.grade, score, why, veto, url: c.url, source: c.source });
}
out.sort((a, b) => (a.veto ? 1 : 0) - (b.veto ? 1 : 0) || b.score - a.score);
const ranked = out.filter((r) => !r.veto);
const vetoed = out.filter((r) => r.veto);
writeFileSync(join(ROOT, "inbox", `rank-${DATE}.json`), JSON.stringify({ date: DATE, ranked, vetoed }, null, 2));

if (argv.includes("--json")) { console.log(JSON.stringify({ ranked: ranked.slice(0, TOP), vetoed: vetoed.length }, null, 2)); process.exit(0); }
console.log(`rank-leads · ${DATE} · ${ranked.length} candidate(s) ranked, ${vetoed.length} vetoed (closed, senior, 3+ years, Rust)`);
ranked.slice(0, TOP).forEach((r, i) => console.log(`  ${i + 1}. [${r.grade}] ${r.score}  ${r.company}: ${r.role}\n       ${r.why.join(", ")}${r.url ? `\n       ${r.url}` : ""}`));
if (!ranked.length) console.log("  nothing new to rank (everything graded A or B is already handled)");
else if (ranked.length > TOP) console.log(`  (+${ranked.length - TOP} more in inbox/rank-${DATE}.json)`);
