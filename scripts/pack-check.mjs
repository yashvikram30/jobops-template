#!/usr/bin/env node
/**
 * pack-check.mjs: validate a finished application folder so nobody checks it by hand.
 *
 *   node scripts/pack-check.mjs polynomial-ai        # one folder
 *   node scripts/pack-check.mjs --all                # every folder that has a resume or CV
 *   node scripts/pack-check.mjs --all --errors-only  # for a script gate
 *
 * The rules are the ones the skills already state and a human or a model kept re-checking:
 * `voice.md` (no em dash, banned words), `facts.yaml` (banned claims and numbers, Rust and Anchor),
 * the resume and CV format contract (sections present and in order, no duplicate opening verbs, one
 * page and two pages), PDFs that are not stale, and the date guardrails. Errors are things that must
 * not be sent; warnings are worth a look. Exit 1 on any error. Folders last written before the rule
 * existed get a warning where a rule is newer than the folder, never an error, so old sent
 * applications do not turn the whole report red.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { checkPdf } from "./lib/pdf-check.mjs";
import { ROOT, TODAY, loadState, canon, STATUSES, APPLIED_STATUSES } from "./lib/state.mjs";

const args = process.argv.slice(2);
const ALL = args.includes("--all");
const ERRORS_ONLY = args.includes("--errors-only");
// `--all` checks what can still be changed: drafts and leads. A pack that has already gone out cannot be
// fixed, so reporting its old duplicate verbs only trains people to ignore the report. `--include-sent`
// overrides that.
const sentSlugs = new Set();
if (ALL && !args.includes("--include-sent")) {
  const st = loadState();
  for (const c of st.companies.values()) {
    const best = (c.tracker || []).map((t) => t.status).sort((a, b) => (STATUSES[b]?.rank ?? -1) - (STATUSES[a]?.rank ?? -1))[0];
    if (best && APPLIED_STATUSES.includes(best) && c.folder) sentSlugs.add(c.folder.slug);
  }
}
const targets = ALL
  ? readdirSync(join(ROOT, "applications")).filter((d) => !sentSlugs.has(d) && statSync(join(ROOT, "applications", d)).isDirectory() && ["resume.md", "cv.md", "outreach.md"].some((f) => existsSync(join(ROOT, "applications", d, f))))
  : args.filter((a) => !a.startsWith("--"));
if (!targets.length) { console.error("usage: node scripts/pack-check.mjs <slug> | --all"); process.exit(2); }

const BANNED_WORDS = ["leverage", "passionate", "thrilled", "seamless", "align perfectly", "proven track record", "extensive experience", "proficient", "kindly", "sheer", "esteemed", "respected sir"];
// Rules that arrived on a date: a folder written before it gets a warning, not an error.
// the user, 2026-12-14: resumes written from this date say the your employer internship is completed; older files are not swept.
const SMS_DONE_RULE = new Date("2026-12-14T00:00:00").getTime();
const RUST_RULE = new Date("2026-10-10T00:00:00").getTime();
const SECTIONS_RESUME = ["Education", "Experience", "Projects", "Technical Skills", "Achievements"];
const SECTIONS_CV = ["Profile", "Education", "Experience", "Projects", "Technical Skills", "Open Source, Writing and Content", "Hackathons", "Leadership and Activities", "Availability"];
const facts = existsSync(join(ROOT, "profile/facts.yaml")) ? readFileSync(join(ROOT, "profile/facts.yaml"), "utf8") : "";
// A percentage is only allowed if facts.yaml itself uses that exact figure outside the banned list.
const bannedBlock = (facts.match(/^banned_claims:[\s\S]*?^deliberate_omissions:/m) || [""])[0];
const allowedPercents = new Set([...facts.replace(bannedBlock, "").matchAll(/\b(\d+(?:\.\d+)?)\s?%/g)].map((m) => m[1]));

// What an ATS reads from the PDF's text layer and how the page is laid out (scripts/lib/pdf-check.mjs, idea from
// MadsLorentzen/ai-job-search). Errors are things a parser cannot read; layout findings are warnings.
const factPick = (k) => (facts.match(new RegExp(`^\\s+${k}:\\s*"?([^"\\n#]+?)"?\\s*(?:#.*)?$`, "m")) || [])[1]?.trim();
const IDENTITY = { email: factPick("email"), phone: factPick("phone") };
function pdfFindings(pdf, label, headings, E, W) {
  const r = checkPdf(pdf, { ...IDENTITY, headings });
  if (r.skipped) return;
  for (const e of r.errors) E(`${label}: ${e}`);
  for (const w of r.warnings) W(`${label}: ${w}`);
}

function pages(pdf) {
  try { return +(execFileSync("pdfinfo", [pdf], { encoding: "utf8" }).match(/Pages:\s+(\d+)/) || [])[1] || null; } catch { return null; }
}
function page2Lines(pdf) {
  try { return execFileSync("pdftotext", ["-f", "2", "-l", "2", pdf, "-"], { encoding: "utf8" }).split("\n").filter((l) => l.trim()).length; } catch { return null; }
}
const firstWord = (l) => (l.match(/^-\s+\**([A-Za-z][A-Za-z-]*)/) || [])[1];
// Past-tense or otherwise action-led openers that do not end in -ed.
const IRREGULAR = new Set(["Led", "Built", "Wrote", "Won", "Ran", "Made", "Chose", "Drove", "Shipped", "Set", "Cut", "Hosted", "Mentored", "Maintain"]);

function checkFolder(slug) {
  const dir = join(ROOT, "applications", slug);
  const errors = [], warnings = [];
  const E = (m) => errors.push(m), W = (m) => warnings.push(m);
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : null);
  const mtime = (f) => (existsSync(join(dir, f)) ? statSync(join(dir, f)).mtimeMs : 0);
  // Every worked folder carries the link he applies through (the user, 2026-10-30: cards showed
  // "Reveal folder" and no apply link). Folders generated before that date only warn.
  if (existsSync(join(dir, "pack.json"))) {
    let pk = {}; try { pk = JSON.parse(read("pack.json")); } catch { E("pack.json: not valid JSON"); }
    if (!pk.lead_company && pk.generated >= "2026-10-30") E("pack.json: no lead_company (the company name on its inbox/leads.md row; without it the lead card stays in New leads after the work is done)");
    if (!/^https?:\/\//.test(pk.apply_url || "")) (pk.generated >= "2026-10-30" ? E : W)("pack.json: no apply_url (the posting or form he applies through; the board card needs it)");
  }
  const docs = ["resume.md", "cv.md", "outreach.md", "form-answers.md", "cover-letter.md"].filter((f) => existsSync(join(dir, f)));
  const sendable = docs; // everything the user might paste or attach

  for (const f of sendable) {
    // The "Notes for the user" section is for him, not for sending: it quotes the posting and may hold a
    // percentage or an em dash from the source. Everything above it is what gets pasted or attached.
    const t = (read(f) || "").split(/^## Notes for the user/m)[0];
    if (/—/.test(t)) E(`${f}: contains an em dash (the top "an AI wrote this" tell)`);
    for (const w of BANNED_WORDS) if (new RegExp(`\\b${w}\\b`, "i").test(t)) E(`${f}: banned word "${w}"`);
    for (const m of t.matchAll(/\b(\d+(?:\.\d+)?)\s?%/g)) if (!allowedPercents.has(m[1])) E(`${f}: the figure "${m[0]}" is not in facts.yaml`);
    if (/\busers?\b/i.test(t) && /Example Project/i.test(t) && /\b(\d[\d,.]*\+?|many|thousands?|hundreds?)\s+(active\s+)?users\b/i.test(t)) E(`${f}: a user count for Example Project (there are none)`);
    if (/\b(go|golang|kubernetes)\b/i.test(t) && /\b(experience|expert|proficien|skilled)\b[^.\n]{0,40}\b(go|golang|kubernetes)\b|\b(go|golang|kubernetes)\b[^.\n]{0,20}\bexperience\b/i.test(t)) W(`${f}: may claim Go or Kubernetes depth (avoid_claiming)`);
  }
  for (const f of ["resume.md", "cv.md"]) {
    const t = read(f);
    if (!t) continue;
    const rustHit = /\brust\b|\banchor\b/i.test(t.replace(/\[GitHub\]|\banchor text\b/gi, ""));
    if (rustHit && mtime(f) >= RUST_RULE) E(`${f}: lists Rust or Anchor (the user, 2026-10-10: none on any resume or CV)`);
    // sections, in order
    const heads = [...t.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
    const want = f === "resume.md" ? SECTIONS_RESUME : SECTIONS_CV;
    const missing = want.filter((h) => !heads.includes(h));
    if (missing.length) E(`${f}: missing section(s): ${missing.join(", ")}`);
    else if (want.join("|") !== heads.filter((h) => want.includes(h)).join("|")) E(`${f}: sections are out of order`);
    // opening verbs
    // Only Experience and Projects bullets are action statements; Achievements, Hackathons and the like are lists.
    const body = (t.match(/^## Experience[\s\S]*?(?=^## (?!Experience|Projects))/m) || [t])[0];
    const bullets = body.split("\n").filter((l) => /^-\s+\S/.test(l));
    const verbs = bullets.map(firstWord).filter(Boolean);
    const seen = new Map();
    for (const v of verbs) seen.set(v, (seen.get(v) || 0) + 1);
    const dups = [...seen].filter(([, n]) => n > 1).map(([v]) => v);
    if (dups.length && f === "resume.md") E(`${f}: repeated opening verb(s): ${dups.join(", ")}`);   // a CV repeats across entries; only the one-page resume is scored on it
    const odd = verbs.filter((v) => !/(ed|d)$/.test(v) && !IRREGULAR.has(v));
    if (odd.length) W(`${f}: bullets that may open with a noun, not a past-tense verb: ${[...new Set(odd)].join(", ")}`);
    // date guardrails
    const t0 = TODAY();
    // the user, 2026-12-14: the your employer internship is completed. July 2026 – December 2026, past tense, never Present.
    if (/your employer @ July 2026 – Present/.test(t) && t0 >= "2026-12-14" && mtime(f) >= SMS_DONE_RULE) E(`${f}: your employer reads Present, but the internship is completed (the user, 2026-12-14): write July 2026 – December 2026 in the past tense`);
    if (/your previous employer @ [^\n]*Present/.test(t)) E(`${f}: your previous employer reads Present (it was a contract that ended Nov 2025)`);
    // the PDF
    const pdfBase = f === "resume.md" && existsSync(join(dir, "your_name_resume.pdf")) ? "your_name_resume.pdf" : f.replace(/\.md$/, ".pdf");   // the user, 2026-12-15: new resumes are your_name_resume.pdf; older folders keep resume.pdf
    const pdf = join(dir, pdfBase);
    if (!existsSync(pdf)) E(`${pdfBase}: missing (run resume-pdf.mjs)`);
    else {
      if (mtime(f) > statSync(pdf).mtimeMs + 1000) E(`${pdfBase}: older than ${f}, so it is stale (re-render)`);
      pdfFindings(pdf, pdfBase, f === "resume.md" ? SECTIONS_RESUME : [], E, W);
      const n = pages(pdf);
      if (f === "resume.md" && n && n !== 1) E(`resume.pdf: ${n} pages, must be 1`);
      if (f === "cv.md" && n) {
        if (n > 2) E(`cv.pdf: ${n} pages, must be at most 2`);
        if (n === 2) { const l = page2Lines(pdf); if (l !== null && l < 25) W(`cv.pdf: page 2 has only ${l} lines (a CV that is one page plus a few lines is worse than either)`); }
        if (n === 1) W(`cv.pdf: only 1 page (the CV is meant to be the fuller record)`);
      }
    }
  }
  // outreach sanity
  const o = read("outreach.md");
  if (o) {
    const first = o.split(/^## /m).slice(1).find((s) => /^\s*(\d+\.|Email 1)/.test(s) && /Subject:/.test(s));
    if (first) {
      const body = first.split(/Subject:[^\n]*\n/)[1]?.split(/\n\(|\n---/)[0] || "";
      const words = body.trim().split(/\s+/).filter(Boolean).length;
      if (words > 130) W(`outreach.md: first email is ${words} words (the voice rule is 50 to 125)`);
      if (words && words < 40) W(`outreach.md: first email is only ${words} words`);
    }
  }
  // The board shows every application email as copy-ready fields plus an "Open in Gmail" button
  // (standing rule, the user 2026-10-14), by parsing `## Title` then a `**Subject:**` line. An outreach.md
  // that names a recipient address but has no section the board can parse would silently show nothing.
  if (o) {
    const hasAddr = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.test(o.split(/\n## /)[0]);
    const parsable = o.split(/^## /m).slice(1).some((sec) => /^\**Subject:\**[ \t]*.+\n/m.test(sec.slice(sec.indexOf("\n") + 1)));
    if (hasAddr && !parsable) E("outreach.md: names a recipient address but no `## Title` section has a `**Subject:**` line, so the board cannot show the email or open it in Gmail");
  }
  // creative brief (cold segment): the board draws it, so it must have the parts the board reads
  const brief = read("creative-brief.md");
  if (brief) {
    if (!/^\*\*Format:\*\*\s*\S/m.test(brief)) W("creative-brief.md: no `**Format:**` line, so the board cannot show the format badge");
    if (!/^\|.*\|\s*$/m.test(brief) && !/^>/m.test(brief)) W("creative-brief.md: neither a timed script table nor handwritten `>` lines, so the card has nothing to show");
    if (/—/.test(brief)) E("creative-brief.md: contains an em dash (the lines the user says or writes must not)");
    const out = read("outreach.md") || "";
    if (/\[VIDEO LINK\]/.test(out) && !/do not send before/i.test(out)) W("outreach.md: has a [VIDEO LINK] placeholder but no \"do not send before the video exists\" banner");
  }
  // the cover letter PDF (an upload slot): the letterhead's contact details must extract, the page must not be a hole
  if (existsSync(join(dir, "cover-letter.pdf"))) pdfFindings(join(dir, "cover-letter.pdf"), "cover-letter.pdf", [], E, W);
  // log
  const log = read("log.md");
  if (!log) W("log.md: missing");
  if (existsSync(join(dir, "resume.md")) && !existsSync(join(dir, "cover-letter.md"))) W("cover-letter.md: missing (every job gets a cover letter in place of the CV, the user 2026-10-14)");
  return { slug, errors, warnings };
}

const results = targets.map(checkFolder);
let errCount = 0, warnCount = 0;
for (const r of results) {
  errCount += r.errors.length; warnCount += r.warnings.length;
  if (!r.errors.length && (!r.warnings.length || ERRORS_ONLY)) { if (!ALL) console.log(`${r.slug}: clean`); continue; }
  console.log(`\n${r.slug}`);
  for (const e of r.errors) console.log(`  ✗ ${e}`);
  if (!ERRORS_ONLY) for (const w of r.warnings) console.log(`  · ${w}`);
}
console.log(`\npack-check: ${results.length} folder(s), ${errCount} error(s), ${warnCount} warning(s)`);
process.exit(errCount ? 1 : 0);
