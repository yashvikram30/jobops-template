import { test } from "node:test";
import assert from "node:assert/strict";
import { isGenericCareersUrl as g, checkReferralHeadings as c, normUrl } from "./posting-proof.mjs";

test("generic careers pages are rejected", () => {
  for (const u of ["https://www.sigmoid.com/careers/", "https://www.sigmoid.com/careers/current-openings/", "https://job-boards.greenhouse.io/sigmoid",
    "https://jobs.lever.co/acme", "https://acme.com", "https://www.linkedin.com/posts/x_hiring-123", "not a url"]) assert.ok(g(u), u);
});
test("specific postings pass", () => {
  for (const u of ["https://jobs.ashbyhq.com/aiprise/3763c791-a387-4078-9ca4-00cbfbf9b1a6", "https://www.linkedin.com/jobs/view/4496104195/",
    "https://job-boards.greenhouse.io/sigmoid/jobs/123", "https://acme.com/careers/backend-engineer-intern", "https://acme.com/jobs?gh_jid=99",
    "https://fa-extu-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/4658"]) assert.ok(!g(u), u);
});
const md = (head, st = "invite-sent") => `### ${head}\n- **A B** — Eng @ X | 2nd° | state: ${st} | 2026-12-08 | why\n`;
test("new heading with a generic url fails (the Sigmoid case)", () => {
  const r = c(md("Sigmoid, DE Intern — added 2026-12-07 (job URL https://www.sigmoid.com/careers/ ; NOT APPLIED YET)"), {});
  assert.equal(r.length, 1); assert.match(r[0].why, /generic/);
});
test("specific but unverified fails, verified passes", () => {
  const h = md("Acme, SWE — added 2026-12-08 (job URL https://acme.com/jobs/swe-1 ;)");
  assert.equal(c(h, {}).length, 1);
  assert.equal(c(h, { [normUrl("https://acme.com/jobs/swe-1")]: { date: "2026-12-08" } }).length, 0);
});
test("old headings, closed people and missing url", () => {
  assert.equal(c(md("Old — added 2026-12-05 (job URL https://x.com/careers/)"), {}).length, 0);
  assert.equal(c(md("New — added 2026-12-08 (job URL https://x.com/careers/)", "closed"), {}).length, 0);
  assert.equal(c(md("New — added 2026-12-08 (no link)"), {}).length, 1);
});

{
  const { isClosed } = await import("./posting-proof.mjs");
  const { default: assert } = await import("node:assert/strict");
  const text = "<span>the job you are trying to apply for is no longer available.</span>";
  assert.equal(isClosed({ status: 200, text }), true);
  assert.equal(isClosed({ status: 200, text, seen: "Apply Now" }), true);
  assert.equal(isClosed({ status: 200, text, hiddenClosed: true }), true); // needs a browser read
  assert.equal(isClosed({ status: 200, text, seen: "Apply Now", hiddenClosed: true }), false);
  assert.equal(isClosed({ status: 404, text: "", seen: "Apply Now", hiddenClosed: true }), true);
  console.log("isClosed: ok");
}
