#!/usr/bin/env node
/**
 * review-evidence: the deterministic half of the "work it" review (the user, 2026-10-27).
 *
 *   node scripts/review-evidence.mjs <slug> [--json]
 *
 * The reviewer subagent (.claude/agents/work-reviewer.md, Haiku) is cheap and independent, but it should not be
 * asked to count things a script can count. This gathers what is checkable without judgment and prints it as one
 * evidence bundle: the files, the tracker and lead rows, pack-check, the PDF text layer as an ATS reads it, a
 * mechanical resume pre-check (the ats-score pre-checks), every number and link in the documents, every email
 * address with where it came from, and every question and the register of each outbound email.
 *
 * It judges nothing and writes nothing but applications/{slug}/review-evidence.json. The reviewer reads this,
 * re-fetches the posting itself, and writes applications/{slug}/review.md.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { loadTracker, loadLeads, key } from "./lib/state.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const slug = process.argv[2];
if (!slug || slug.startsWith("--")) { console.error("usage: node scripts/review-evidence.mjs <slug> [--json]"); process.exit(2); }
const dir = join(ROOT, "applications", slug);
if (!existsSync(dir)) { console.error(`no folder applications/${slug}`); process.exit(2); }

const rd = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "");
const facts = readFileSync(join(ROOT, "profile/facts.yaml"), "utf8");
const MY_EMAIL = (facts.match(/^\s*email:\s*(\S+)/m) || [])[1] || "";
const MY_PHONE = ((facts.match(/^\s*phone:\s*"?([^"\n]+)/m) || [])[1] || "").replace(/\D/g, "");
const sh = (cmd, args, opts = {}) => { try { return execFileSync(cmd, args, { encoding: "utf8", cwd: ROOT, timeout: 60000, stdio: ["ignore", "pipe", "pipe"], ...opts }); } catch (e) { return `${e.stdout || ""}${e.stderr || ""}`; } };

const out = { slug, generated: new Date().toISOString() };

// 1. files
out.files = readdirSync(dir).map((f) => ({ file: f, bytes: statSync(join(dir, f)).size, modified: statSync(join(dir, f)).mtime.toISOString().slice(0, 16) }));

// 2. tracker row and lead row
const norm = (s) => key(s || "");
const trow = loadTracker().find((r) => norm(r.company) === norm(slug) || norm(r.company).includes(norm(slug)) || norm(slug).includes(norm(r.company)));
out.tracker = trow ? { company: trow.company, role: trow.role, grade: trow.grade, channel: trow.channel, ats: trow.ats, status: trow.status, notes: String(trow.notes || "").slice(0, 400) } : null;
const lrow = loadLeads().find((r) => norm(r.name) === norm(slug) || (norm(slug).length > 3 && (norm(r.name).includes(norm(slug)) || norm(slug).includes(norm(r.name)))));
out.lead = lrow ? { company: lrow.name, grade: lrow.grade, role: lrow.role, link: lrow.link, links: lrow.links, why: String(lrow.why || "").slice(0, 700), raw: readFileSync(join(ROOT, "inbox/leads.md"), "utf8").split("\n")[lrow.line].slice(0, 1200) } : null;

// 3. pack-check, the project's own validator
out.packCheck = sh("node", ["scripts/pack-check.mjs", slug]).trim().split("\n").slice(-25);

// 4. the PDF as an ATS reads it
const pdfs = out.files.filter((f) => f.file.endsWith(".pdf")).map((f) => f.file);
out.pdf = {};
for (const p of pdfs) {
  const path = join(dir, p);
  const info = sh("pdfinfo", [path]);
  const text = sh("pdftotext", ["-layout", path, "-"]);
  const mdName = p === "your_name_resume.pdf" ? "resume.md" : p.replace(".pdf", ".md");
  const md = rd(mdName);
  const stale = md && out.files.find((f) => f.file === mdName) && statSync(join(dir, mdName)).mtimeMs > statSync(path).mtimeMs + 1000;
  out.pdf[p] = {
    pages: +(info.match(/Pages:\s+(\d+)/) || [])[1] || null,
    textChars: text.length,
    hasEmail: !!MY_EMAIL && text.includes(MY_EMAIL),
    hasPhone: !!MY_PHONE && text.replace(/\D/g, "").includes(MY_PHONE),
    headingsInOrder: ["Education", "Experience", "Projects", "Technical Skills", "Achievements"].map((h) => [h, text.indexOf(h)]),
    olderThanMarkdown: !!stale,
    first500: text.replace(/[ \t]+/g, " ").slice(0, 500),
  };
}
out.pdfCheck = sh("node", ["scripts/pdf-check.mjs", ...pdfs.map((p) => join("applications", slug, p))]).trim().split("\n").slice(0, 20);

// 5. mechanical resume pre-checks (ats-score skill)
const resume = rd("resume.md");
if (resume) {
  const bullets = resume.split("\n").filter((l) => /^\s*-\s/.test(l)).map((l) => l.replace(/^\s*-\s*/, "").replace(/\*\*/g, ""));
  const verbs = bullets.map((b) => b.split(/\s+/)[0].replace(/[^A-Za-z]/g, ""));
  const nonVerb = bullets.filter((b, i) => !/^(?:[A-Z][a-z]+(?:ed|ned|ted|ted)|Led|Built|Wrote|Ran|Won|Made|Set|Put|Took)$/.test(verbs[i]));
  const count = {}; verbs.forEach((v) => (count[v] = (count[v] || 0) + 1));
  const filler = ["end-to-end", "production-grade", "robust", "cutting-edge", "best-in-class", "results-driven", "spearheaded", "utilized", "responsible for", "helped", "worked on", "various", "several", "deep dive", "synergy", "leverage", "passionate", "seamless", "proficient"];
  out.resumeMechanics = {
    bullets: bullets.length,
    openersNotPastTenseVerb: nonVerb.map((b) => b.slice(0, 70)),
    repeatedVerbs: Object.entries(count).filter(([, n]) => n >= 2).map(([v, n]) => `${v} x${n}`),
    fillerHits: filler.filter((w) => new RegExp(`\\b${w}\\b`, "i").test(resume)),
    sectionsMissing: ["Education", "Experience", "Projects", "Technical Skills", "Achievements"].filter((h) => !new RegExp(`^##\\s+${h}`, "mi").test(resume)),
    words: resume.split(/\s+/).length,
  };
}

// 6. every number and link in the documents, against facts.yaml
const docs = { "resume.md": resume, "cover-letter.md": rd("cover-letter.md"), "outreach.md": rd("outreach.md") };
const factsNums = new Set([...facts.matchAll(/\d[\d,.]*/g)].map((m) => m[0].replace(/[.,]$/, "")));
out.numbers = {};
out.links = {};
for (const [f, t] of Object.entries(docs)) {
  if (!t) continue;
  const body = t.replace(/https?:\/\/\S+/g, " ");
  const nums = [...new Set([...body.matchAll(/\b\d[\d,.]*\+?%?/g)].map((m) => m[0].replace(/[.,]$/, "")))];
  out.numbers[f] = nums.map((n) => ({ n, inFacts: factsNums.has(n.replace(/[+%]/g, "")) })).filter((x) => !x.inFacts).map((x) => x.n);
  const full = [...t.matchAll(/https?:\/\/[^\s)\]>"']+/g)].map((m) => m[0].replace(/[.,;]+$/, ""));
  const bare = [...t.matchAll(/\b(?:github\.com|[\w-]+\.vercel\.app)\/[^\s)\]>"']*/g)].map((m) => "https://" + m[0].replace(/[.,;]+$/, ""));
  out.links[f] = [...new Set([...full, ...bare])].slice(0, 12);
}
const allLinks = [...new Set(Object.values(out.links).flat())].filter((u) => !/linkedin\.com|x\.com|docs\.google|airtable/.test(u)).slice(0, 14);
out.linkStatus = Object.fromEntries(allLinks.map((u) => [u, (sh("curl", ["-s", "-o", "/dev/null", "-L", "-m", "12", "-A", "Mozilla/5.0", "-w", "%{http_code}", u]).trim() || "?")]));

// 7. email addresses and where they came from
const corpus = Object.fromEntries(["dossier.md", "tech-read.md", "log.md"].map((f) => [f, rd(f)]));
const ob = rd("outreach.md");
const addrs = [...new Set((ob.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []).map((a) => a.replace(/[.,]$/, "")))].filter((a) => a !== MY_EMAIL);
out.addresses = addrs.map((a) => ({
  address: a,
  inDossierOrLog: Object.entries(corpus).filter(([, t]) => t.includes(a)).map(([f]) => f),
  inLeadRow: !!(out.lead && out.lead.raw.includes(a)),
  inTrackerRow: !!(out.tracker && JSON.stringify(out.tracker).includes(a)),
}));

// 8. outbound email: register, length, every question
const sections = ob.split(/\n(?=## )/).slice(1).map((s) => {
  const title = s.split("\n")[0].replace(/^##\s*/, "");
  const subject = (s.match(/\*\*Subject:\*\*\s*(.+)/) || [])[1] || null;
  const body = s.replace(/^##.*\n/, "").replace(/\*\*Subject:\*\*.*\n/, "").trim();
  const sentences = body.replace(/\n+/g, " ").split(/(?<=[.?!])\s+/);
  return {
    title, subject,
    words: body.split(/\s+/).length,
    salutation: (body.match(/^(Dear [^,\n]+|Hi[^,\n]*|Hello[^,\n]*)[,\n]/) || [])[1] || null,
    close: (body.match(/\n(Regards|Best|Thanks|Thank you|Cheers|Sincerely)[^\n]*,?\s*\n/) || [])[1] || null,
    questions: sentences.filter((x) => x.includes("?")),
    emDash: body.includes("—"),
    bannedWords: ["leverage", "passionate", "thrilled", "seamless", "kindly", "proficient", "esteemed", "respected sir", "extensive experience", "proven track record"].filter((w) => new RegExp(`\\b${w}\\b`, "i").test(body)),
    volunteeredGaps: (body.match(/I (?:have not|haven't|do not have|don't have|lack|am not)[^.]*\./gi) || []).slice(0, 3),
  };
});
out.outbound = sections;
const isIndia = /india|bengaluru|bangalore|mumbai|gurugram|gurgaon|hyderabad|pune|noida|delhi|chennai|\.in\b|inr|lpa/i.test(JSON.stringify(out.tracker || "") + (out.lead?.raw || "") + ob.slice(0, 600));
out.indiaRegisterExpected = isIndia;

writeFileSync(join(dir, "review-evidence.json"), JSON.stringify(out, null, 1));
if (process.argv.includes("--json")) console.log(JSON.stringify(out, null, 1));
else console.log(`review-evidence: applications/${slug}/review-evidence.json (${out.files.length} files, ${pdfs.length} pdf, ${sections.length} email section(s), ${out.addresses.length} address(es))`);
