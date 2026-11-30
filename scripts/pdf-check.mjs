#!/usr/bin/env node
/**
 * pdf-check: text-layer and layout check on one or more PDFs. pack-check.mjs runs this on every resume and
 * cover letter; use it directly to look at one.
 *
 *   node scripts/pdf-check.mjs applications/serpco/resume.pdf
 *   node scripts/pdf-check.mjs applications/*\/resume.pdf --quiet
 *
 * Library and rationale: scripts/lib/pdf-check.mjs. Exit 1 on an error, never on a warning.
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkPdf } from "./lib/pdf-check.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const facts = readFileSync(join(ROOT, "profile/facts.yaml"), "utf8");
const pick = (k) => (facts.match(new RegExp(`^\\s+${k}:\\s*"?([^"\\n#]+?)"?\\s*(?:#.*)?$`, "m")) || [])[1]?.trim();
export const IDENTITY = { email: pick("email"), phone: pick("phone") };

const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const quiet = process.argv.includes("--quiet");
if (!files.length) { console.error("usage: node scripts/pdf-check.mjs <file.pdf> ..."); process.exit(2); }
let errs = 0;
for (const f of files) {
  const isResume = /resume\.pdf$/.test(f);
  const r = checkPdf(f, { ...IDENTITY, headings: isResume ? ["Education", "Experience", "Projects", "Technical Skills", "Achievements"] : [] });
  if (r.skipped) { console.log(`${f}: skipped (${r.skipped})`); continue; }
  errs += r.errors.length;
  if (quiet && !r.errors.length && !r.warnings.length) continue;
  console.log(`${f}: ${r.errors.length ? "ERRORS" : r.warnings.length ? "warnings" : "clean"}`);
  for (const e of r.errors) console.log(`  ✗ ${e}`);
  for (const w of r.warnings) console.log(`  · ${w}`);
}
process.exit(errs ? 1 : 0);
