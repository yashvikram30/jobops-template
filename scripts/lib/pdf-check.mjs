/**
 * pdf-check: look at a compiled resume or cover-letter PDF the way a parser and a reader would.
 *
 * The idea is from MadsLorentzen/ai-job-search (tools/verify_pdf.py and tools/verify_layout.py, MIT), rewritten
 * for our HTML-to-PDF output. pack-check.mjs already counts pages; a resume can have the right page count and
 * still be a bad document, and an ATS reads the text layer, not the picture:
 *
 *   text layer   the contact details the user's forms depend on (email, phone) must extract as literal text; no
 *                private-use or replacement glyphs (icon fonts and broken encodings turn the email into boxes);
 *                the section headings must come out in order (a two-column layout interleaves lines).
 *   layout       measured from word boxes (`pdftotext -bbox-layout`), not eyeballed: a hole in the middle of a
 *                page, a non-final page that stops early, a thin last page, text running into the bottom margin.
 *
 * Pure functions take the extracted text or word boxes, so the tests need no PDF. Poppler (`pdftotext`) is the
 * only dependency, the same one pack-check already uses; without it the checks return `skipped`, never a failure.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const PUA = /[-�]/g;

export function extract(pdf, args = []) {
  try { return execFileSync("pdftotext", [...args, pdf, "-"], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }); } catch { return null; }
}

/** Text-layer findings from extracted text. `identity` = { email, phone }, `headings` = expected order. */
export function checkTextLayer(text, { email, phone, headings = [] } = {}) {
  const errors = [], warnings = [];
  const flat = text.replace(/\s+/g, " ");
  if (email && !flat.toLowerCase().includes(email.toLowerCase())) errors.push(`the email ${email} does not extract as text (an ATS would read an empty contact field)`);
  if (phone) {
    const digits = (s) => s.replace(/\D/g, "");
    if (!digits(flat).includes(digits(phone))) errors.push(`the phone ${phone} does not extract as text`);
  }
  const bad = flat.match(PUA);
  if (bad) errors.push(`${bad.length} private-use or replacement glyph(s) in the text layer (an icon font or broken encoding: an ATS reads them as garbage)`);
  if (headings.length) {
    const at = headings.map((h) => flat.toLowerCase().indexOf(h.toLowerCase()));
    const found = headings.filter((_, i) => at[i] >= 0);
    const missing = headings.filter((_, i) => at[i] < 0);
    if (missing.length) warnings.push(`heading(s) not found in the text layer: ${missing.join(", ")}`);
    const pos = at.filter((n) => n >= 0);
    if (found.length > 1 && pos.some((n, i) => i && n < pos[i - 1])) errors.push("section headings come out of order in the text layer (a multi-column layout interleaves lines; a parser reads it scrambled)");
  }
  return { errors, warnings };
}

/** Parse `pdftotext -bbox-layout` into pages of line boxes. */
export function parseBBox(xml) {
  const pages = [];
  for (const pm of xml.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)) {
    const lines = [...pm[3].matchAll(/<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">/g)]
      .map((m) => ({ x0: +m[1], y0: +m[2], x1: +m[3], y1: +m[4] }));
    pages.push({ width: +pm[1], height: +pm[2], lines });
  }
  return pages;
}

/**
 * Layout findings from pages of line boxes (points, origin top-left).
 *   hole        a vertical gap between two consecutive lines well above the page's own typical gap
 *   early end   a non-final page whose last line stops short of the bottom margin
 *   thin last   a multi-page document whose last page is mostly empty
 *   margin      a line inside the bottom margin (text pushed into where a footer or the trim lives)
 */
export function checkLayout(pages, { holePt = 48, earlyFrac = 0.80, thinFrac = 0.30, marginPt = 28 } = {}) {
  const errors = [], warnings = [];
  pages.forEach((p, i) => {
    const n = i + 1, last = i === pages.length - 1;
    const lines = [...p.lines].sort((a, b) => a.y0 - b.y0);
    if (!lines.length) { errors.push(`page ${n} has no text`); return; }
    for (let k = 1; k < lines.length; k++) {
      const gap = lines[k].y0 - lines[k - 1].y1;
      if (gap > holePt) warnings.push(`page ${n}: a ${Math.round(gap)}pt gap between lines (a hole, usually an entry that moved to the next page)`);
    }
    const bottom = Math.max(...lines.map((l) => l.y1));
    if (bottom > p.height - marginPt) warnings.push(`page ${n}: text reaches ${Math.round(p.height - bottom)}pt from the bottom edge (inside the margin)`);
    if (!last && bottom < p.height * earlyFrac) warnings.push(`page ${n} stops at ${Math.round((bottom / p.height) * 100)}% of the page height, short of the bottom (an entry was pushed to the next page)`);
    if (last && pages.length > 1 && bottom < p.height * thinFrac) warnings.push(`last page is only ${Math.round((bottom / p.height) * 100)}% full (reads as unfinished)`);
  });
  return { errors, warnings };
}

export function checkPdf(pdf, opts = {}) {
  if (!existsSync(pdf)) return { skipped: "file not found", errors: [], warnings: [] };
  const text = extract(pdf, ["-layout"]);
  if (text === null) return { skipped: "pdftotext not available", errors: [], warnings: [] };
  const t = checkTextLayer(text, opts);
  const xml = extract(pdf, ["-bbox-layout"]);
  const l = xml ? checkLayout(parseBBox(xml), opts.layout) : { errors: [], warnings: [] };
  return { errors: [...t.errors, ...l.errors], warnings: [...t.warnings, ...l.warnings] };
}
