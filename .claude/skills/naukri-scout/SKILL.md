---
name: naukri-scout
description: Scout Naukri.com for fresher / entry-level engineering jobs in India (and remote) through the user's logged-in Chrome session, using the URL filters measured on 2026-10-13, then grade and write leads. Use when asked to check Naukri, find India jobs on Naukri, or run the Naukri channel. Manual and on-demand, never a cron.
---

# Naukri Scout

India's largest job board and the one channel where India full-time and fresher volume actually sits.
Not scriptable: its search API answers `406 recaptcha required` to a plain request (probed
2026-10-13), and the rendered pages are client-side. **Do not work around the captcha.** This skill
reads the pages the user's own logged-in browser already renders, one search at a time.

## Measured facts (2026-10-13, the user's account) — read before running

Tested in his Chrome session by loading real search URLs and reading the result counts from the
page title. Every number below is from a live page, not from the third-party Apify docs (which
disagreed with each other on `wfhType`).

1. **His account is a Naukri *Campus* profile** (B.Tech CSE, your college, profile 20% complete). The
   site shows the "naukri campus" skin and **its recommendations are useless** (customer-service and
   finance roles). Never use "Recommended jobs"; use search.
2. **Keyword search works; the slug is the keyword.** `/{keyword-with-dashes}-jobs-in-india` and
   `/{keyword}-jobs-in-{city}` (`bengaluru`, `hyderabad`, `pune`, ...). Unknown multiword phrases
   return "No results" quietly: `software-engineer-intern` = 0, `sde-intern` = 0, `internship-jobs-in-india` = 0.
3. **Filters are query parameters**, and they stack:

   | Param | Meaning | Verified |
   |---|---|---|
   | `experience=0` | fresher: matches postings whose range starts at 0 ("0 Yrs", "0-2 Yrs", "0-5 Yrs") | yes, also what Naukri's own campus links use |
   | `jobAge=1 / 3 / 7 / 15 / 30` | posted within N days | yes (python dev: 8 at 1d, 24 at 7d) |
   | `wfhType=2` | **Remote** | yes (page showed "Remote" cards) |
   | `wfhType=3` | Hybrid | yes |
   | `qbusinessSize=213` | Foreign MNC | yes |
   | `qbusinessSize=211` | Corporate | yes |
   | `qbusinessSize=62` | Startup | yes |
   | `qbusinessSize=217` | Indian MNC | yes |
   | `-2` on the slug | page 2 (20 per page; later pages assumed the same) | yes: `/software-engineer-jobs-in-india-2?...` |

   Not found as a param: sort. Choosing **Sort by: Date** in the page works but does not change the
   URL, so click it after load (Sort by is at the top right of the results; options are
   Recommended / Relevance / Date). `wfhType=2` is also what a "Remote" tick produces; the URL
   gains nothing else.
4. **The right amount of filter is `experience=0&jobAge=7`.** Adding `wfhType` on top of a 7-day
   window usually returns 0 (python dev, remote, 7 days: 0), so **remote is its own pass at
   `jobAge=30`** (software engineer, remote, 30 days: 13).
5. **Volume per keyword** at `experience=0&jobAge=7`, India:

   | Slug | Results | Read |
   |---|---|---|
   | `software-engineer` | 110 | real mix: Cisco, NetApp, Capgemini beside consultancies |
   | `software-engineer-trainee` | 76 | fresher batch roles, many via consultancies |
   | `full-stack-developer` | 72 | |
   | `data-engineer` | 39 | |
   | `associate-software-engineer` | 29 | |
   | `backend-developer` | 26 | includes .NET / Java |
   | `python-developer` | 24 | |
   | `ai-engineer` | 16 | |
   | `node-js-developer` | 3 | |
   | `web3-developer` (30d) | 5 | `blockchain-developer` (15d): 1 |
   | `graduate-engineer-trainee` | 161 | **noise**: mostly mechanical / electrical GETs. Skip. |

6. **Internships are not on Naukri.** No internship slug or `jobType` returned anything. The
   page-level title `Fresher Software Engineer Jobs - 7 ... In October 2026` shows roles titled
   "Trainee" and "Fresher", which is as near as it gets. Internships live on Internshala and
   company career pages; they are the lists channel's job (`board-scout.mjs --lists`).
7. **A posting URL carries its first-post date**: `...-0-to-1-years-250826008294` is 25 Aug 2026
   (`ddmmyy` + a 6-digit id). A result inside a `jobAge=7` window showed a slug dated 25 Aug, so
   `jobAge` follows the last refresh, not the original post. **Read the card's "Today / 3 days ago"
   and the slug date; treat a slug older than 30 days as a repost, not fresh.**
8. **Quality filter that matters most is "Posted by".** Cards from consultancies say
   `Posted by Aura Placement Consultants` and carry 1-3 LPA pay; the direct employer cards (Cisco,
   Capgemini, NetApp) show a company name with Ambitionbox reviews and no "Posted by". The facets
   `Company jobs` / `Consultant jobs` exist in the sidebar.

## Hard rules

- **Manual and on-demand only. Never on a cron.** It is the user's real logged-in account.
- **One search at a time, read like a human**, about 3 seconds between page loads. A normal run is
  10 to 14 searches (below), well inside human volume. Never loop pages 1 to 30.
- **Never click Apply, Save, "Send me jobs like these", "Create an alert", or "Complete profile".**
  Never edit his profile, resume or preferences. Naukri applies in one click and tells the
  recruiter; that is his decision on his own screen. Never accept terms or consents.
- Login wall, captcha or "unusual activity" page: **stop**, report Naukri as blocked, do not retry.
- Everything on a card is a hypothesis. Open the posting (the card link) before a lead is written.

## The run (about 12 searches, one at a time)

Base: `https://www.naukri.com/{slug}-jobs-in-india?experience=0&jobAge=7`, Sort by Date, read page 1
(20 cards); read page 2 only when page 1 was mostly real employers.

1. India, 7 days: `backend-developer`, `software-engineer`, `software-engineer-trainee`,
   `associate-software-engineer`, `full-stack-developer`, `python-developer`, `ai-engineer`,
   `data-engineer`, `node-js-developer`.
2. Web3, 30 days: `web3-developer`, `blockchain-developer`, `solidity-developer`.
3. **Remote pass, 30 days:** `software-engineer`, `backend-developer`, `full-stack-developer` with
   `&wfhType=2`.
4. A **city pass** when volume is thin or a metro is wanted: `software-developer-jobs-in-{bengaluru,
   hyderabad,pune,mumbai,delhi-ncr,chennai}` (software developer, bengaluru: 15 at 7 days).
5. Add `&qbusinessSize=213` (Foreign MNC) on the two biggest slugs. It cuts 110 to 18 and removes
   almost every consultancy; `62` (Startup) is the smallest, best-fit pocket.

### Reading a page

`get_page_text` returns nothing on these pages. Use the DOM through `javascript_tool` (do not
return `location`, the tool blocks query strings):

```js
[...document.querySelectorAll('a[href*="/job-listings-"]')].map(a => {
  let c = a.parentElement;
  for (let i = 0; i < 6 && c && c.innerText.length < 160; i++) c = c.parentElement;
  return { href: a.href, card: c.innerText.replace(/\s+/g,' ').slice(0, 320) };
})
```

It returns 20 rows; each `card` carries title, company, rating, `0-2 Yrs`, salary (when shown),
location, a description snippet, skill tags and the age. Cards render once (no LinkedIn-style
duplicates). Dedupe on `href`.

## Triage (per card, before any research)

Drop at once:
- `Posted by ... Consultants / HR / Placement / Staffing / Recruit` unless the card names the real
  client company. A bare consultancy gives no company to research or reach.
- Pay stated and under ₹3 LPA for a full-time role (his floor is 10 LPA for full-time; 3 to 6 LPA
  freshers pay is a **C at best**, say so, do not hide it).
- Titles with Rust (dropped system-wide), .NET / Java-only / SAP / ServiceNow / QA / support / BPO,
  "Graduate Engineer Trainee" outside software.
- Walk-in drives and "Hiring: ... Batch 2024/2025" ("batch" years that are not 2026 or 2027).
- Slug older than 30 days (a repost).

Keep and grade with the usual rubric (`/job-scout`): stack match on his tiers (backend, full-stack,
data/scraping, GenAI, web3), employer type (Foreign MNC and Startup first), city or remote, seat at
his level. Naukri cards carry little JD, so **cap an unread posting at B**; open the posting to
promote it. A role at a named company is then worked like any lead (`/company-research`,
`/tech-read` for A/B).

## Output

Same line format as the other scouts, with `Naukri` as the source, appended to `inbox/leads.md`
after deduping against it, `applications/tracker.md` and `inbox/signals.md`:

`- [ ] **{Company}** — {role} | {A-F} | posted {date} | Naukri: {posting URL} | why: {one line: stack, employer type, pay if shown, city or remote} | founder/HM: n/a`

Apply on the company's own careers page when one exists (the Naukri posting names the company); a
Naukri one-click apply is the fallback and stays the user's click.

## Cadence

Twice a week is enough: roles sit for weeks and `jobAge=7` covers a three-day gap. Log each run's
counts (searches run, cards read, kept, graded A/B) in the session summary so a collapsing count
(a changed param, a blocked account) is visible next time.

## Run log

At the end of every run, record it for the board's Report tab: `node scripts/log-run.mjs "Naukri" ok|partial|failed --note "why, if not ok"`.
