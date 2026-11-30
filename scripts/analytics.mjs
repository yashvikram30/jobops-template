#!/usr/bin/env node
/**
 * analytics.mjs: every number the pipeline has, as one data object and one page. Fonts (Inter, Instrument Serif, JetBrains Mono) come from Google Fonts when online; offline it falls back to the system fonts.
 *
 *   node scripts/analytics.mjs           # write analytics.html at the repo root
 *   node scripts/analytics.mjs --open    # also open it
 *   node scripts/analytics.mjs --json    # print the data object and exit
 *
 * The board serves the same page live at http://localhost:7777/analytics (data at /api/analytics),
 * so this module exports `buildAnalytics()` and `renderAnalytics()`. Nothing here re-parses
 * tracker.md or leads.md on its own: the join comes from lib/state.mjs, which is the only place
 * allowed to read them. The rest are the append-only logs (run-log.jsonl, .query-log.json) and the
 * two hand-kept lists (referrals.md, cold.md). No dependencies and no scripts from outside; the only network request is the font stylesheet, and the page works without it.
 *
 * Honesty rule: a rate from fewer than 10 rows is printed with its count and flagged as thin, and
 * the "insights" strip says so instead of declaring a winner from a sample of three.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import { loadState, loadLeads, loadTracker, STATUSES, APPLIED_STATUSES, applicationCounts, ROOT } from "./lib/state.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (p) => { try { return readFileSync(join(ROOT, p), "utf8"); } catch { return ""; } };
const HEARD = ["replied", "screening", "interview", "offer", "rejected"];
const PLAY = ["replied", "screening", "interview", "offer"];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const dayNum = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / 86400000);
const addDays = (s, n) => new Date((dayNum(s) + n) * 86400000).toISOString().slice(0, 10);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---- classifiers: free-text channel, framing and lead source into a few honest buckets -------
export const channelOf = (t = "") =>
  /cold/i.test(t) ? "Cold outreach"
  : /referral|alumn|1st|degree|warm|\bdm\b|linkedin dm|direct message/i.test(t) ? "Referral / DM"
  : /@|e-?mail|mailto/i.test(t) ? "Email"
  : /form|portal|ats|greenhouse|workday|keka|ashby|lever|workable|careers|apply|easy apply|wellfound|waas|unstop/i.test(t) ? "Portal / form"
  : "Other";
export const framingOf = (t = "") =>
  /web3|solana|solidity|crypto/i.test(t) ? "Web3"
  : /genai|llm|rag|agent|\bai\b/i.test(t) ? "GenAI"
  : /full[- ]?stack|front|react|mern/i.test(t) ? "Full-stack"
  : /backend|data|scrap|infra|python|django|node/i.test(t) ? "Backend / data"
  : "Other";
export const sourceOf = (links = [], text = "") => {
  const l = (links[0] || "").toLowerCase(), t = text.toLowerCase();
  if (/news\.ycombinator/.test(l) || /hn:/.test(t)) return "Hacker News";
  if (/ycombinator\.com|workatastartup/.test(l)) return "YC grid";
  if (/linkedin\.com/.test(l)) return "LinkedIn";
  if (/(^|\/\/)(x|twitter)\.com/.test(l)) return "X";
  if (/ashbyhq|greenhouse|lever\.co|workable|myworkday|oraclecloud|careers|jobs\./.test(l)) return "Careers pages";
  if (/wellfound|remoteok|remotive|himalayas|weworkremotely|tokyodev|japan-dev|arbeitnow|cryptocurrencyjobs/.test(l)) return "Job boards";
  if (/github\.com/.test(l)) return "GitHub lists";
  return "Other";
};

const tally = (rows, keyFn) => {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r) || "Other";
    const e = m.get(k) || { k, n: 0, heard: 0, play: 0 };
    e.n++; if (HEARD.includes(r.status)) e.heard++; if (PLAY.includes(r.status)) e.play++;
    m.set(k, e);
  }
  return [...m.values()].map((e) => ({ ...e, rate: e.n ? e.heard / e.n : 0, thin: e.n < 10 })).sort((a, b) => b.n - a.n);
};

export function buildAnalytics() {
  const st = loadState();
  const today = st.today;
  const tracker = loadTracker();
  const leads = loadLeads("inbox/leads.md");
  const signals = loadLeads("inbox/signals.md");
  const counts = applicationCounts(st);
  const applied = tracker.filter((r) => APPLIED_STATUSES.includes(r.status));
  const best = new Map(); // company -> best-ranked tracker row
  for (const r of tracker) {
    const p = best.get(r.key);
    if (!p || (STATUSES[r.status]?.rank ?? -1) > (STATUSES[p.status]?.rank ?? -1)) best.set(r.key, r);
  }

  // Funnel, one company counted once at the furthest stage it reached.
  const comps = [...st.companies.values()];
  const worked = comps.filter((c) => c.folder && (c.folder.has.dossier || c.folder.has.resume || c.folder.has.outreach)).length;
  const rank = (c) => Math.max(-1, ...(c.tracker || []).map((r) => STATUSES[r.status]?.rank ?? -1));
  const funnel = [
    { k: "Companies seen", v: comps.length, note: "in leads, signals or the tracker" },
    { k: "Worked up", v: worked, note: "a folder with real work in it" },
    { k: "Drafted", v: comps.filter((c) => rank(c) >= 3).length, note: "drafted or beyond" },
    { k: "Applied", v: comps.filter((c) => rank(c) >= 4 && rank(c) !== 1.5).length, note: "sent, per the tracker" },
    { k: "Heard back", v: comps.filter((c) => (c.tracker || []).some((r) => HEARD.includes(r.status))).length, note: "reply, screen, interview, offer or a clear no" },
    { k: "Screening or beyond", v: comps.filter((c) => (c.tracker || []).some((r) => ["screening", "interview", "offer"].includes(r.status))).length, note: "screening, interview or offer" },
    { k: "Offers", v: comps.filter((c) => (c.tracker || []).some((r) => r.status === "offer")).length, note: "" },
  ];

  // Status mix across applied rows.
  const statusMix = Object.entries(applied.reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {}))
    .map(([k, v]) => ({ k, label: STATUSES[k]?.label || k, v, group: STATUSES[k]?.group || "waiting" }))
    .sort((a, b) => (STATUSES[a.k]?.rank ?? 0) - (STATUSES[b.k]?.rank ?? 0));

  // Daily applications by grade for the last 70 days (the page slices 14, 28 or 70), plus the running total.
  const days = Array.from({ length: 70 }, (_, i) => addDays(today, i - 69));
  const grades = ["A", "B", "C", "D"];
  const perDay = days.map((d) => {
    const row = { d, A: 0, B: 0, C: 0, D: 0, total: 0 };
    for (const r of applied) if (r.date === d) { const g = grades.includes(r.grade) ? r.grade : "D"; row[g]++; row.total++; }
    return row;
  });
  const dated = applied.filter((r) => isDate(r.date)).sort((a, b) => a.date.localeCompare(b.date));
  const cumulative = days.map((d) => ({ d, v: dated.filter((r) => r.date <= d).length }));
  const last7 = perDay.slice(-7).reduce((s, r) => s + r.total, 0);
  const prev7 = perDay.slice(-14, -7).reduce((s, r) => s + r.total, 0);

  // Response analysis.
  const respDays = applied.filter((r) => HEARD.includes(r.status) && isDate(r.date) && isDate(r.statusDate))
    .map((r) => dayNum(r.statusDate) - dayNum(r.date)).filter((n) => n >= 0 && n < 60);
  const buckets = [["same day", 0, 0], ["1-2 days", 1, 2], ["3-5 days", 3, 5], ["6-10 days", 6, 10], ["11+ days", 11, 99]]
    .map(([k, lo, hi]) => ({ k, v: respDays.filter((n) => (k === "same day" ? n === 0 : n >= lo && n <= hi)).length }));
  const byGrade = tally(applied, (r) => (grades.includes(r.grade) ? r.grade : "Ungraded")).sort((a, b) => a.k.localeCompare(b.k));
  const byChannel = tally(applied, (r) => channelOf(r.channel));
  const byFraming = tally(applied, (r) => framingOf(r.framing));

  // Per week (Monday start), 10 weeks: sends, how many of those sends have since been answered, leads posted.
  const monday = (d) => { const dt = new Date(`${d}T00:00:00Z`); return addDays(d, -((dt.getUTCDay() + 6) % 7)); };
  const firstMon = addDays(monday(today), -63);
  const perWeek = Array.from({ length: 10 }, (_, i) => {
    const w0 = addDays(firstMon, i * 7), w1 = addDays(w0, 6);
    const sent = applied.filter((r) => isDate(r.date) && r.date >= w0 && r.date <= w1);
    return { w: w0, sends: sent.length, heard: sent.filter((r) => HEARD.includes(r.status)).length, leads: leads.filter((l) => l.posted && l.posted >= w0 && l.posted <= w1).length };
  });
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((k, i) => ({ k, v: dated.filter((r) => (new Date(`${r.date}T00:00:00Z`).getUTCDay() + 6) % 7 === i).length }));
  const leadFlowGrade = days.map((d) => {
    const row = { d, A: 0, B: 0, C: 0, D: 0 };
    for (const l of leads) if (l.posted === d) row[["A", "B", "C"].includes(l.grade) ? l.grade : "D"]++;
    return row;
  });
  // Framing by channel: where the sends went and how each cell answered.
  const framesK = ["GenAI", "Full-stack", "Backend / data", "Web3", "Other"], chansK = ["Email", "Portal / form", "Referral / DM", "Cold outreach", "Other"];
  const matrix = framesK.map((f) => chansK.map((c) => {
    const rs = applied.filter((r) => framingOf(r.framing) === f && channelOf(r.channel) === c);
    return { f, c, n: rs.length, heard: rs.filter((r) => HEARD.includes(r.status)).length };
  }));

  // Lead pile.
  const leadGrade = ["A", "B", "C", "D", "F"].map((g) => {
    const rs = leads.filter((l) => l.grade === g);
    return { k: g, open: rs.filter((l) => l.box === " ").length, done: rs.filter((l) => l.box === "d" || l.box === ">").length, passed: rs.filter((l) => l.box === "x").length };
  });
  const leadSource = tally(leads.map((l) => ({ ...l, status: l.box === "d" ? "sent" : "lead" })), (l) => sourceOf(l.links, l.why))
    .map((e) => ({ k: e.k, n: e.n, used: e.heard }));

  // Drafted-and-waiting ages, overdue follow-ups.
  const draftedAge = tracker.filter((r) => r.status === "drafted" && best.get(r.key) === r)
    .map((r) => ({ company: r.company, grade: r.grade, age: isDate(r.statusDate || r.date) ? dayNum(today) - dayNum(r.statusDate || r.date) : null }))
    .sort((a, b) => (b.age ?? -1) - (a.age ?? -1));
  // Overdue comes straight from the join (state.mjs decides it), so this page and the board never disagree.
  const overdue = comps.filter((c) => c.overdue && c.followUp)
    .map((c) => ({ company: c.display, grade: c.grade, late: dayNum(today) - dayNum(c.followUp), status: c.status }))
    .sort((x, y) => y.late - x.late);

  // Scouts and runs.
  const log = read("inbox/run-log.jsonl").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const runDays = [...new Set(log.map((r) => r.date))].sort().slice(-14);
  const runsPerDay = runDays.map((d) => {
    const rs = log.filter((r) => r.date === d);
    return { d, runs: new Set(rs.map((r) => r.run)).size, ok: rs.filter((r) => r.status === "ok").length, bad: rs.filter((r) => r.status !== "ok").length };
  });
  const lastBrowser = new Map();
  for (const r of log.filter((x) => x.kind === "browser")) lastBrowser.set(r.name, r);
  const channels = [...lastBrowser.values()].map((r) => ({ name: r.name, status: r.status, date: r.date, note: r.note || "" }));
  const latestDay = runDays.at(-1);
  const sourceRows = Object.entries(log.filter((r) => r.kind === "source" && r.date === latestDay)
    .reduce((m, r) => ((m[r.name] = (m[r.name] || 0) + (r.rows || 0)), m), {}))
    .map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v).slice(0, 10);
  // Per-source series (rows pulled per day) for small multiples, and per-host health over every logged run.
  const srcDays = runDays.slice(-10);
  const srcNames = [...new Set(log.filter((r) => r.kind === "source").map((r) => r.name))];
  const sourceSeries = srcNames.map((name) => {
    const series = srcDays.map((d) => ({ d, v: Math.max(0, ...log.filter((r) => r.kind === "source" && r.name === name && r.date === d).map((r) => r.rows || 0)) }));
    return { name, series, last: series.at(-1)?.v || 0, total: series.reduce((a, x) => a + x.v, 0), peak: Math.max(...series.map((x) => x.v)) };
  }).sort((a, b) => b.total - a.total).slice(0, 9);
  const hostHealth = Object.values(log.filter((r) => r.kind === "http").reduce((m, r) => {
    const e = (m[r.name] ||= { name: r.name, runs: 0, ok: 0, last: r.status }); e.runs++; if (r.status === "ok") e.ok++; e.last = r.status; return m;
  }, {})).map((e) => ({ ...e, rate: e.runs ? e.ok / e.runs : 1 })).sort((a, b) => a.rate - b.rate || b.runs - a.runs).slice(0, 8);
  let queryCells = {};
  try { queryCells = JSON.parse(read("inbox/.query-log.json")).cells || {}; } catch {}
  const queries = Object.entries(Object.values(queryCells).reduce((m, c) => ((m[c.channel] = (m[c.channel] || 0) + c.runs), m), {})).map(([k, v]) => ({ k, v }));

  // Hand-kept lists.
  const refs = read("inbox/referrals.md").split("\n").filter((l) => /^- \*\*/.test(l) && /state:/.test(l)).map((l) => {
    const s = (l.match(/state:\s*\**\s*([a-z-]+)/i) || [])[1]?.toLowerCase() || "queued";
    return { state: s, first: /1st°/.test(l) };
  });
  const refMix = Object.entries(refs.reduce((m, r) => ((m[r.state] = (m[r.state] || 0) + 1), m), {})).map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v);
  const cold = read("inbox/cold.md").split("\n").filter((l) => /^\|/.test(l) && !/^\|\s*(company|-)/i.test(l)).map((l) => l.split("|").map((s) => s.trim()));
  const coldRows = cold.filter((c) => c.length >= 8).map((c) => ({ company: c[1], person: c[2], channel: c[3], method: c[4], state: c[6], date: c[7] }));

  // Activity heatmap: 10 weeks of anything that moved (a send, a lead posted, a scout run).
  const heatDays = Array.from({ length: 70 }, (_, i) => addDays(today, i - 69));
  const heat = heatDays.map((d) => ({
    d, sends: applied.filter((r) => r.date === d).length, leads: leads.filter((l) => l.posted === d).length,
    runs: new Set(log.filter((r) => r.date === d).map((r) => r.run)).size,
  })).map((h) => ({ ...h, v: h.sends * 3 + h.leads + Math.min(h.runs, 3) }));

  const clocks = comps.filter((c) => c.followUp && ["sent", "followed-up"].includes(c.status)).length;
  const gauges = {
    heard: applied.length ? applied.filter((r) => HEARD.includes(r.status)).length / applied.length : 0,
    onTime: clocks ? Math.max(0, 1 - overdue.length / clocks) : 1, clocks,
    cleared: (counts.drafted + counts.applied) ? counts.applied / (counts.drafted + counts.applied) : 0,
  };

  // Plain sentences, each backed by a number on the page.
  const insights = [];
  const heardN = applied.filter((r) => HEARD.includes(r.status)).length;
  insights.push(`${applied.length} applications sent, ${heardN} heard back (${applied.length ? Math.round((100 * heardN) / applied.length) : 0}%).`);
  if (respDays.length) insights.push(`When a company answers, the median wait is ${median(respDays)} day${median(respDays) === 1 ? "" : "s"} (${respDays.length} answers measured).`);
  const trusted = (arr) => arr.filter((e) => e.n >= 10).sort((a, b) => b.rate - a.rate)[0];
  const enough = byChannel.filter((e) => e.n >= 10), bc = trusted(byChannel), top = byChannel[0];
  insights.push(enough.length >= 2
    ? `Best channel so far: ${bc.k}, ${Math.round(bc.rate * 100)}% heard back across ${bc.n} sends.`
    : top ? `${top.k} is the main route (${top.n} sends, ${Math.round(top.rate * 100)}% heard back). No other channel has 10 sends yet, so there is nothing fair to compare it with.` : "No sends yet.");
  insights.push(`Pace: ${last7} sends in the last 7 days against ${prev7} the week before.`);
  if (draftedAge.length) insights.push(`${draftedAge.length} drafts are waiting for you to send. The oldest, ${draftedAge[0].company}, is ${draftedAge[0].age ?? "?"} days old.`);
  if (overdue.length) insights.push(`${overdue.length} follow-up${overdue.length === 1 ? " is" : "s are"} overdue.`);
  insights.push(`${leads.filter((l) => l.box === " ").length} leads are still undecided; ${leads.filter((l) => l.box === "x").length} have been passed.`);

  return {
    generated: new Date().toISOString(), today,
    kpi: {
      applied: counts.applied, waiting: counts.waiting, inPlay: counts.inPlay, closed: counts.closed, drafted: counts.drafted,
      heard: heardN, heardRate: applied.length ? heardN / applied.length : 0, medianDays: median(respDays),
      leadsOpen: leads.filter((l) => l.box === " ").length, leadsTotal: leads.length, overdue: overdue.length,
      last7, prev7, cold: coldRows.length, referrals: refs.length, refsFirst: refs.filter((r) => r.first).length,
      runs: new Set(log.map((r) => r.run)).size, signals: signals.length,
    },
    funnel, statusMix, perDay, cumulative, buckets, responseSample: respDays.length, perWeek, weekday, matrix, framesK, chansK, gauges,
    byGrade, byChannel, byFraming, leadGrade, leadSource, leadFlowGrade, draftedAge, overdue,
    runsPerDay, channels, sourceRows, sourceSeries, hostHealth, queries, refMix, coldRows, heat, insights,
  };
}

export function renderAnalytics(data = buildAnalytics()) {
  const css = readFileSync(join(HERE, "analytics.css"), "utf8");
  const js = readFileSync(join(HERE, "analytics.client.js"), "utf8");
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en" data-theme="auto">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;600&display=swap">
<title>JobOps Analytics</title>
<style>${css}</style>
<script>try{var t=localStorage.getItem("jobops-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}</script>
</head>
<body>
<div class="bg" aria-hidden="true"></div><div class="grain" aria-hidden="true"></div>
<div id="app"></div>
<script id="data" type="application/json">${json}</script>
<script>${js}</script>
</body>
</html>`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const data = buildAnalytics();
  if (process.argv.includes("--json")) { console.log(JSON.stringify(data, null, 1)); process.exit(0); }
  const out = join(ROOT, "analytics.html");
  writeFileSync(out, renderAnalytics(data));
  console.log(`analytics.html written: ${data.kpi.applied} applied, ${data.kpi.leadsOpen} open leads, ${data.kpi.runs} runs logged\n${out}`);
  if (process.argv.includes("--open")) { try { execSync(`open "${out}"`); } catch {} }
}
