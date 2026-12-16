#!/usr/bin/env node
// node scripts/verify-posting.mjs <posting-url> [--seen "what you read on the live page"] [--hidden-closed]
// The gate before any referral ask or application (the user, 2026-12-07, after Sigmoid: five people were asked to refer him
// for a role that did not exist). Passes only for ONE specific posting that loads and is not closed. A JS-only page the
// script cannot read: open it in Chrome, then record with --seen "<job title + location you saw>". Records the proof in
// inbox/.posting-verified.json, which consistency.mjs checks against inbox/referrals.md.
import { tlsFetch } from "./lib/http.mjs";
import { isClosed, isGenericCareersUrl, recordVerified } from "./lib/posting-proof.mjs";
import { today } from "./lib/today.mjs";

const a = process.argv.slice(2);
const url = a.find((x) => /^https?:/.test(x));
const si = a.indexOf("--seen");
const seen = si >= 0 ? a[si + 1] : "";
if (!url) { console.log('Usage: verify-posting.mjs <posting-url> [--seen "title, location as read in Chrome"]'); process.exit(2); }
if (isGenericCareersUrl(url)) {
  console.log(`FAIL generic page, not one posting: ${url}\nFind the exact posting (an id or slug that names the seat). If none exists, there is no job: no referral ask, no application.`);
  process.exit(1);
}
let status = 0, text = "";
try { const r = await tlsFetch(url, { noStale: true }); status = r.status; text = (await r.text()).slice(0, 400000); } catch (e) { status = 0; text = String(e); }
const hiddenClosed = a.includes("--hidden-closed"); // only with --seen: the "closed" line is in the HTML but not on screen
if (isClosed({ status, text, seen, hiddenClosed })) { console.log(`FAIL posting is closed or gone (HTTP ${status}): ${url}\nIf you read the live page and it takes applications, rerun with --seen "<what you saw>" --hidden-closed.`); process.exit(1); }
// ATS and JS career sites answer 200 with a generic shell for a job that does not exist (CLAUDE.md, gates note): a fetch proves nothing there.
const shell = /(ashbyhq|greenhouse|lever\.co|workable|oraclecloud|myworkdayjobs|smartrecruiters|linkedin)\./i.test(url);
if (status === 200 && text.length > 2000 && !seen && !shell) {
  recordVerified(url, { date: today(), how: "fetched", status });
  console.log(`OK verified ${today()} (HTTP 200): ${url}\nNow write "job URL ${url}" in the referrals.md heading.`); process.exit(0);
}
if (seen) { recordVerified(url, { date: today(), how: "read in browser", seen }); console.log(`OK recorded from your read of the live page (${seen}): ${url}`); process.exit(0); }
console.log(`UNCONFIRMED (HTTP ${status}, page unreadable by script): open ${url} in Chrome, read the title and location, then rerun with --seen "<what you saw>". Until then: no asks.`);
process.exit(1);
