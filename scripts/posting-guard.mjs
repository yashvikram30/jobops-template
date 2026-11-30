#!/usr/bin/env node
/**
 * posting-guard: scan third-party text for hidden content and prompt-injection shapes before an agent reads it.
 *
 *   node scripts/posting-guard.mjs --in page.html --html            # one saved page, cleaned text on stdout
 *   cat post.txt | node scripts/posting-guard.mjs --text            # stdin
 *   node scripts/posting-guard.mjs --json --in page.html            # findings as JSON
 *   node scripts/posting-guard.mjs --scan-inbox [--date YYYY-MM-DD] # every scout file of the day, one verdict
 *
 * `--scan-inbox` is what /jobsearch runs after the scriptable scouts: it reads inbox/{boards,hnjobs,yc,careers,
 * lists}-DATE.json plus the day's raw text fields, scans each posting, writes the flagged ones to
 * inbox/guard-DATE.json and prints them. A flagged posting is evidence to look at, never a decision, and it
 * never blocks anything. The browser half runs the single-page form on whatever it fetches (see the skills).
 *
 * Library: scripts/lib/posting-guard.mjs. Ported from MadsLorentzen/ai-job-search tools/posting_guard.py (MIT).
 */
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { guard } from "./lib/posting-guard.mjs";
import { today } from "./lib/today.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const has = (n) => argv.includes(`--${n}`);
const val = (n) => { const i = argv.indexOf(`--${n}`); return i === -1 ? null : argv[i + 1]; };

if (has("scan-inbox")) {
  const date = val("date") || today();
  const inbox = join(ROOT, "inbox");
  const files = readdirSync(inbox).filter((f) => new RegExp(`^(boards|hnjobs|yc|careers|lists)-${date}\\.json$`).test(f));
  const flagged = [];
  let scanned = 0;
  for (const f of files) {
    let data;
    try { data = JSON.parse(readFileSync(join(inbox, f), "utf8")); } catch { continue; }
    for (const r of data.hits ?? data.leads ?? data.rows ?? (Array.isArray(data) ? data : [])) {
      const text = [r.title, r.company, r.oneLiner, r.why?.join?.(" "), r.text, r.description, r.snippet, r.body].filter(Boolean).join("\n");
      if (!text) continue;
      scanned++;
      const g = guard(text, { html: /<\s*(html|body|div|p|span)\b/i.test(text) });
      if (g.flagged) flagged.push({ file: f, id: r.id, company: r.company, title: r.title, url: r.url || r.jobUrl || r.hnUrl, flags: g.findings.flags, lines: g.findings.instructionLines.slice(0, 3) });
    }
  }
  writeFileSync(join(inbox, `guard-${date}.json`), JSON.stringify({ date, files, scanned, flagged }, null, 2));
  console.log(`posting guard · ${date} · ${scanned} postings in ${files.length} scout file(s)`);
  if (!files.length) console.log("  no scout files for this date, nothing scanned");
  if (!flagged.length) console.log("  clean: nothing hidden, no instruction-shaped lines");
  for (const x of flagged) {
    console.log(`  ⚠ ${x.company || "?"} · ${x.title || x.id} (${x.file})\n      ${x.flags.join("; ")}${x.lines.length ? `\n      > ${x.lines.join("\n      > ")}` : ""}${x.url ? `\n      ${x.url}` : ""}`);
  }
  if (flagged.length) console.log(`\n  ${flagged.length} flagged: read each before it becomes a lead; a flag is advice, not a verdict. Saved to inbox/guard-${date}.json`);
  process.exit(0);
}

const file = val("in");
if (file && !existsSync(file)) { console.error(`cannot read ${file}`); process.exit(2); }
const raw = file ? readFileSync(file, "utf8") : readFileSync(0, "utf8");
const g = guard(raw, { html: has("html") ? true : has("text") ? false : undefined });
if (has("json")) console.log(JSON.stringify({ verdict: g.verdict, flagged: g.flagged, findings: g.findings, text: g.text }, null, 2));
else {
  console.log(g.verdict);
  for (const l of g.findings.instructionLines) console.log(`  > ${l}`);
  for (const h of g.findings.hiddenBlocks) console.log(`  hidden: ${h}`);
  console.log("--- text ---");
  console.log(g.text);
}
process.exit(0);
