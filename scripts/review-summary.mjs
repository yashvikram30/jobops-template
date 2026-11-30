#!/usr/bin/env node
/**
 * review-summary: one table of every work-reviewer verdict (applications/{slug}/review.md), newest data wins.
 *
 *   node scripts/review-summary.mjs [--write]      # --write saves inbox/review-summary-DATE.md
 *
 * The reviewer (.claude/agents/work-reviewer.md) writes one review.md per folder; this reads the Verdict, ATS and
 * "One line for the user" lines out of them so the whole queue can be read at a glance. It judges nothing.
 */
import { readdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { today } from "./lib/today.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const rows = [];
for (const slug of readdirSync(join(ROOT, "applications"))) {
  const f = join(ROOT, "applications", slug, "review.md");
  if (!existsSync(f)) continue;
  const t = readFileSync(f, "utf8");
  const verdict = (t.match(/\*\*Verdict:\s*(PASS|FIX|BLOCK)/i) || [])[1]?.toUpperCase() || "?";
  const ats = (t.match(/\*\*ATS:\*\*\s*([^\n(]+)/) || [])[1]?.trim().replace(/\s*\/\s*100/, "") || "?";
  const one = (t.match(/## One line for the user\s*\n+([^\n]+)/) || [])[1] || "";
  rows.push({ slug, verdict, ats, one: one.replace(/\|/g, "/").trim() });
}
const order = { BLOCK: 0, FIX: 1, PASS: 2, "?": 3 };
rows.sort((a, b) => order[a.verdict] - order[b.verdict] || a.slug.localeCompare(b.slug));
const count = (v) => rows.filter((r) => r.verdict === v).length;
let md = `# Reviewer summary ${today()}\n\n${rows.length} reviewed: ${count("BLOCK")} BLOCK, ${count("FIX")} FIX, ${count("PASS")} PASS.\n\n| folder | verdict | ATS | read first |\n|---|---|---|---|\n`;
for (const r of rows) md += `| ${r.slug} | ${r.verdict} | ${r.ats} | ${r.one} |\n`;
console.log(md);
if (process.argv.includes("--write")) { writeFileSync(join(ROOT, `inbox/review-summary-${today()}.md`), md); console.log(`saved inbox/review-summary-${today()}.md`); }
