#!/usr/bin/env node
/**
 * Regression test for scripts/lib/pdf-check.mjs: the pure checks, on synthetic text and word boxes, so no PDF or
 * Poppler is needed. Each failure below is one that passes a page count and still ruins the document.
 *
 *   node scripts/lib/pdf-check.test.mjs      # must stay at 0 failures
 */
import { checkTextLayer, checkLayout, parseBBox } from "./pdf-check.mjs";

let failures = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
  if (!ok) failures++;
};
const id = { email: "a@b.co", phone: "+00 00000 00000" };
const H = ["Education", "Experience", "Projects"];

check("clean text layer", checkTextLayer("the user a@b.co +00 00000 00000\nEducation\nExperience\nProjects", { ...id, headings: H }).errors, []);
check("email missing is an error", checkTextLayer("the user +00 00000 00000", id).errors.length, 1);
check("email split by a line break still counts", checkTextLayer("the user a@b.co\n+00 00000\n00000", id).errors, []);
check("phone digits are compared, not spacing", checkTextLayer("a@b.co +00 00000 00000", id).errors, []);
check("icon-font glyphs are an error", checkTextLayer(" a@b.co +00 00000 00000", id).errors.length, 1);
check("headings out of order are an error", checkTextLayer("Projects\nEducation\nExperience", { headings: H }).errors.length, 1);
check("a missing heading is a warning", checkTextLayer("Education\nExperience", { headings: H }).warnings.length, 1);

const page = (lines, h = 800) => ({ width: 600, height: h, lines: lines.map(([y0, y1]) => ({ x0: 40, y0, x1: 500, y1 })) });
const dense = Array.from({ length: 50 }, (_, i) => [40 + i * 14, 52 + i * 14]);
check("a dense page is clean", checkLayout([page(dense)]).warnings, []);
check("a hole in the middle is flagged", checkLayout([page([[40, 52], [60, 72], [200, 212], [220, 232]])], { earlyFrac: 0 }).warnings.length, 1);
check("a non-final page that stops early is flagged", checkLayout([page([[40, 52], [60, 72]]), page(dense)]).warnings.length, 1);
check("a thin last page is flagged", checkLayout([page(dense), page([[40, 52], [60, 72]])]).warnings.length, 1);
check("a one-page document is not 'thin'", checkLayout([page(dense)]).warnings.some((w) => /last page/.test(w)), false);
check("text in the bottom margin is flagged", checkLayout([page([...dense.slice(0, 40), [785, 797]])]).warnings.some((w) => /margin/.test(w)), true);
check("an empty page is an error", checkLayout([page([])]).errors.length, 1);

const xml = '<page width="595.0" height="842.0"><flow><block><line xMin="10.5" yMin="20.5" xMax="300.5" yMax="31.5"><word>x</word></line></block></flow></page>';
check("bbox parser reads lines", parseBBox(xml)[0].lines, [{ x0: 10.5, y0: 20.5, x1: 300.5, y1: 31.5 }]);

console.log(failures ? `\n${failures} failure(s)` : "\npdf-check: all checks pass");
process.exit(failures ? 1 : 0);
