#!/usr/bin/env node
/**
 * prune-closed.mjs — drop the regenerable bulk from folders whose application is over.
 *
 *   node scripts/prune-closed.mjs            # dry run: list what would go
 *   node scripts/prune-closed.mjs --apply    # delete it
 *
 * Only folders whose joined status (lib/state.mjs) is `rejected` or `ghosted` are touched.
 * Removed: PDFs that regenerate from their .md (resume.pdf, cv.pdf, cover-letter.pdf),
 * pack.json (the extension's autofill payload) and stack-probe.json (raw probe output; the
 * conclusions live in tech-read.md). Kept: dossier, tech-read, outreach, resume.md, cv.md,
 * cover-letter.md, log. Those are the record of what was sent, and what a repost starts from.
 *
 * A PDF is only removed while a text source for the folder remains, so a folder never drops
 * out of `folderComplete` (dossier + resume|outreach|pack) because of a prune.
 */
import { existsSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadState } from "./lib/state.mjs";

const apply = process.argv.includes("--apply");
const CLOSED = new Set(["rejected", "ghosted"]);
const PDF_SOURCE = { "resume.pdf": "resume.md", "your_name_resume.pdf": "resume.md", "cv.pdf": "cv.md", "cover-letter.pdf": "cover-letter.md" };
const ALWAYS = ["pack.json", "stack-probe.json"];

const state = loadState();
const companies = state.companies instanceof Map ? [...state.companies.values()] : (state.companies || []);
let files = 0, bytes = 0, folders = 0;

for (const c of companies) {
  if (!c.folder || !CLOSED.has(c.status)) continue;
  const dir = join(ROOT, "applications", c.folder.slug);
  const doomed = [];
  for (const f of ALWAYS) if (c.folder.files.includes(f)) doomed.push(f);
  for (const [pdf, src] of Object.entries(PDF_SOURCE)) {
    if (!c.folder.files.includes(pdf)) continue;
    // the PDF has a text twin, or the folder still has outreach.md to stay complete on
    if (c.folder.files.includes(src) || ((pdf === "resume.pdf" || pdf === "your_name_resume.pdf") && c.folder.files.includes("outreach.md"))) doomed.push(pdf);
  }
  if (!doomed.length) continue;
  folders++;
  for (const f of doomed) {
    const p = join(dir, f);
    if (!existsSync(p)) continue;
    const size = statSync(p).size;
    files++; bytes += size;
    console.log(`${apply ? "removed" : "would remove"}  applications/${c.folder.slug}/${f}  (${c.status}, ${(size / 1024).toFixed(0)} KB)`);
    if (apply) unlinkSync(p);
  }
}
console.log(`\n${apply ? "removed" : "would remove"} ${files} file(s), ${(bytes / 1024).toFixed(0)} KB, across ${folders} closed folder(s).${apply ? "" : "  Re-run with --apply."}`);
