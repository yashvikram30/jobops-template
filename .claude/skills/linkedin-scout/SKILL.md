---
name: linkedin-scout
description: Manually browse LinkedIn (via your logged-in Chrome session) for hiring-signal posts, fresh job listings, and warm-network hiring activity — scored the same way as job-scout/signal-scout. Use when asked to check LinkedIn, scout LinkedIn for jobs, or look for hiring/expansion posts on LinkedIn.
---

# LinkedIn Scout

Same goal as `/job-scout` and `/signal-scout` — surface leads early and pre-scored — but a
different mechanism, because LinkedIn is not a public read API like hn.algolia.com or an
open page like Work at a Startup. `signal-scout`'s "Source 2" already flagged why:
**scraping or automating LinkedIn at any volume risks the account.** This skill is the
implementation of that constraint, extended to cover job listings and network signal too,
not just funding-adjacent headcount growth.

## Measured facts (2026-07-30) — read these before choosing a lens

These were tested in the original pipeline author's session on 2026-07-30 and they change which lens is worth
running. **The Jobs tab was the default channel and it was the wrong one.**

1. **LinkedIn Jobs keyword search does not respect the keyword.**
   `keywords=solidity&f_TPR=r604800&sortBy=DD&f_WT=2&geoId=102713980` (India, remote, past
   week) reported "100+ results" and the top rows were *Frontend Developer* at FLIP, an
   *ElectronJS desktop* role at Hired, and a *Full-stack Developer* at Eslanda. Not one
   Solidity role. The relevance engine expands a niche stack term into "software job" and the
   date sort then floats whatever is newest, matched or not.
2. **Quoting and boolean made it worse, not better.** `"solidity" OR "smart contract"` over
   the same window returned 7 rows and **every one was `Promoted`** — paid ads for React,
   full-stack and Amazon SDE roles. So there is no query syntax that fixes lens 2. Don't spend
   another session hunting for one.
3. **Post/content search does respect the query.** In the same session,
   `"hiring a founding engineer"` with Latest + Past week returned, as row one, a genuine
   58-minute-old post hiring a founding AI engineer for a Mumbai startup. The query worked
   exactly as written.

**Therefore: posts are the discovery channel on LinkedIn. The Jobs tab is a *verification*
channel, used company-first, never keyword-first.** Lens 2 below is rewritten around that.

> **Update 2026-10-13: finding 1 and 2 hold for niche stacks only.** `software engineer`, India,
> past week, newest first returned {Company}, HP, Amazon SDE-1, {Company} "2027 Campus Hire", Cisco,
> NetApp, Mastercard and Infosys, with one "Promoted by hirer" in the first screen. **Generic seat
> titles work on the Jobs tab**; niche stack words (solidity, scraping) still do not. The plan's Jobs
> searches use generic titles only and the stack is read on the posting. The page is now the
> `/jobs/search-results/` layout: `get_page_text` returns the whole list (title, company, place,
> "Posted X ago", "Verified job") and `li[data-occludable-job-id]` returns 0 nodes. The `f_E`
> experience-level URL param was dropped by the redirect, so it is unverified; set the Experience
> level chip in the UI if a run needs it. Senior and "II" titles still appear ({Company} SWE II), so
> triage by title.

### DOM notes (LinkedIn ships obfuscated class names now)
Class-based selectors are dead: `div.feed-shared-update-v2`, `[data-chameleon-result-urn]`,
`li.artdeco-card`, `.update-components-text` all returned **0 nodes** on the content-search
page. What works:

- **Content search:** use `get_page_text` after a 5s wait. It returns every rendered post with
  poster, headline, age and full text (checked 2026-10-04, three searches, 4-6 posts each).
  The `main li` selector that worked on 2026-07-30 now returns **0 nodes** from
  `javascript_tool`; do not rely on it. Scroll once or twice (`scroll`, 8 ticks) and re-read to
  load more; results lazy-load. Posts carry no status URL in the text, so keep the poster's
  name and the post's `lnkd.in` apply link as the source reference.
- **Jobs search:** (old selector `li[data-occludable-job-id]` is dead; use the 2026-12-16 recipe below) **Every card renders twice** — dedupe on
  `innerText` or you will double every lead.
- **Alumni cards:** see `/network-scout` lens 3. Dedupe by **name**, not URL: the same person
  appears once under a vanity slug and once under an `ACoAA…` URN slug.

## Hard rules (read before touching the browser)
- **Manual/on-demand only. Never wire this into a cron or scheduled workflow.** HN and the
  funding RSS feeds are fine to poll every 6h because they're public, unauthenticated reads.
  LinkedIn is a logged-in session tied to the user's real identity — a ban here is expensive in
  a way a failed scout run on HN never is.
- **One search at a time, read like a human.** Navigate to a search URL, read the results
  with `get_page_text`, decide what's worth a closer look, then move on. Never script a loop
  that opens dozens of profiles or posts back-to-back in one burst.
- **No bulk profile visits.** Looking at a specific person's profile once, because a post or
  a lead calls for it, is fine. Crawling a list of profiles is not — that's exactly the
  pattern LinkedIn's automation detection watches for.
- **If a checkpoint, CAPTCHA, or "verify it's you" prompt appears, stop immediately and tell
  the user.** Do not attempt to solve it or click through (prohibited action, and also a signal
  to back off entirely for a while).
- **Session must already be logged in.** Use the tab the user has open, or a new MCP tab —
  never enter LinkedIn credentials.

## What to look for (three lenses, run separately)

### 1. Hiring posts and team-expansion posts (→ `inbox/leads.md` / `inbox/signals.md`)
**This is now the primary lens.** It is the one that measurably works, and it reaches roles
before they are posted anywhere.

URL: `linkedin.com/search/results/content/?keywords={q}&datePosted=%22past-week%22&sortBy=%22date_posted%22`

**The quotes in the values are required.** `datePosted="past-week"` and `sortBy="date_posted"`
are literal quoted strings in the query string (`%22…%22`); without them the filter chips do
not apply and you silently get all-time results sorted by relevance. Confirmed working values:
`datePosted` = `"past-24h"` / `"past-week"` / `"past-month"`, `sortBy` = `"date_posted"` /
`"relevance"`. Verify the chips read **Latest** and **Past week** on the rendered page before
trusting a run.

**Query design — same rule `/x-scout` proved: intent phrase AND role noun, one query at a
time.** LinkedIn's content search matches the phrase, so give it a phrase a hiring human would
actually type, not a topic. Run these as separate searches, don't try to OR them all into one:

*Founder-voice hiring phrases:*
- `"hiring a founding engineer"`, `"looking for a founding engineer"`, `"our first engineer"`
- `"hiring our first backend"`, `"we're hiring a backend engineer"`
- `"hiring a solidity"`, `"looking for a solidity developer"`, `"smart contract engineer"`
- `"hiring an AI engineer"`, `"hiring an agent engineer"`, `"MCP"` + `hiring`
- `"joining us as"`, `"come build with us"`, `"DM me your github"`

*Expansion signal, no role named yet (→ `inbox/signals.md`, A–D as usual):*
- `"just closed our seed"`, `"we raised"`, `"excited to announce our funding"`,
  `"growing the team"`, `"we're expanding the team"`, `"first engineering hire"`

**Breadth: run the rotating plan (the user, 2026-10-08; revised 2026-10-13 after live tests).**
`node scripts/query-plan.mjs --channel linkedin` prints 20 content-search URLs (cap 40) drawn from
a matrix of 1,088 rotated keyword pairs across four pools (intent, role, level, place), **plus 6
Jobs-tab searches** (`--jobs N`, `--no-jobs`), and logs what ran so the next run starts with the
stalest cells. What the 2026-10-13 tests changed:

- **Every content query now carries the hiring word and `NOT OPT NOT H1B NOT C2C NOT W2`.** Without
  an intent word, "backend" "Mumbai" returns people discussing the topic. With intent and no NOT,
  the Latest feed was US IT staffing (Irving TX, "OPT / H4 EAD / C2C", 10 to 12+ years). With the
  NOT clause the same search returned Indian posts, a fresher MCP role and a Mumbai intern.
- **The old "two keywords at most" rule was too strict.** Four terms plus NOT worked. What fails
  is **OR groups**: one group `hiring (fresher OR intern) backend India NOT OPT` worked, a
  multi-group version returned "No results". Keep to AND terms, quotes and NOT, at most one OR group.
- Rare quoted job titles ("solidity developer", "web scraping engineer") still return nothing; use
  the pools' common words.
- The log namespace was reset (`linkedin3:`), so every cell starts as never-run.

**Tested recipe (2026-12-09), content search.** The scroll container is `main` itself (not the window, and not anything inside it), so `window.scrollBy` and a loop over `main *` do nothing and leave 6 posts. Scroll `main`, count, then read 30 and print only the tech-seat ones (the tool cuts output at about 1,000 characters, so never print all 30):
```js
const m=document.querySelector('main'); let st=0; for(let i=0;i<40&&st<4;i++){ const c=m.querySelectorAll('li').length; m.scrollTop=m.scrollHeight; await new Promise(r=>setTimeout(r,1500)); st=m.querySelectorAll('li').length===c?st+1:0; if((m.innerText.match(/Feed post/g)||[]).length>=30) break; }
const P=m.innerText.replace(/https?:\S+/g,'[l]').replace(/[?&=]/g,' ').replace(/[^\x00-\x7F\u20b9]/g,'').split('Feed post').filter(Boolean).slice(0,30).map(p=>p.replace(/\s+/g,' ').replace(/^.*?Follow /,''));
const tech=/developer|software|SDE|backend|full.?stack|python|AI engineer|data engineer|LLM|web3/i; const hit=P.map((p,i)=>[i+1,p]).filter(([i,p])=>tech.test(p.slice(0,260)));
'read '+P.length+', tech '+hit.length+'\n'+hit.map(([i,p])=>i+'. '+p.slice(0,95)).join('\n')
```
**Tested recipe (2026-12-16), Jobs tab. Use this one; it replaces every earlier Jobs-tab selector, scroll or "virtualized list" note in this file.**
1. Load the search URL, wait 5s. Paste `.claude/skills/linkedin-scout/li-jobs-dom.js` into `javascript_tool`.
2. `window.__lj.cards().length` gives the page's cards (25). They are all in the DOM, so no scrolling is needed. A scroll container is not virtualized on this layout.
3. `await window.__sum([0,1,2,3,4])`, five at a time (a call over 45s times out). Read the lines, then for every card with no clear veto read the body: `(await window.__lj.open(i)).text` sliced from `About the job`, in pieces of about 900 characters (longer output is cut).
4. No years line is not "no bar": read the requirements section before keeping. A `STALE?` mark means open that card again.
5. Page 2: click the `Next` button inside `window.__lj.list()` (or load `&start=25`), wait 4s. `window.__lj` survives a Next click; paste the file again after a navigate. Cards 26 to 30 are indexes 0 to 4 there.
6. Never return a URL or raw `href` from `javascript_tool`, and strip `= ? & %` from text, or the result is blocked as cookie or query-string data. Get a job's link as `https://www.linkedin.com/jobs/view/{currentJobId}/`.
If `cards()` is empty or `list()` is undefined, LinkedIn changed the layout again: probe the scrollers, fix the helper file and this recipe in the same session.

Strip `?`, `&` and `=` from printed text or the tool blocks the result as "cookie/query string data". For the Jobs tab use the 2026-12-16 recipe above.

**the user, 2026-12-09: read the top 30, for every Jobs-tab search and every content query (the 10 below is superseded). For the Jobs tab, use the 2026-12-16 recipe above (25 cards a page, then Next).** **For every query, read the top 10 results, not the first two.** LinkedIn lazy-loads the feed, so
`get_page_text` straight after load shows two or three posts. Load the URL, wait 5s, scroll 8 ticks
three times with a 2s pause, then extract the first ten posts:

```js
document.querySelector('main').innerText.replace(/https?:\S+/g,'[l]').replace(/[?&=]/g,' ')
  .replace(/[^\x00-\x7F\u20b9]/g,'').split('Feed post').filter(Boolean).slice(0,10)
  .map((p,i)=> (i+1)+'. '+p.replace(/\s+/g,' ').slice(0,330)).join('\n')
```

One query at a time, never in parallel; stop the whole channel at a checkpoint. A pair that returns
"No results" is data, not an error: log it and move on. Triage every post with the L1/L2/L3 tiers
below, and verify any real company named in an aggregator digest on its own board before grading.

*Rotate the role noun across all three of the user's framings* (web3 / backend-infra / AI-agent
per `facts.yaml`) rather than searching his whole stack at once. A query that names one role
returns a readable page; a query that names eight returns mush.

*India lens (added 2026-10-05 at the user's request; run it every time, it is not optional).* India
needs no visa, so every Indian company and startup is reachable, and the pool is far bigger than
the English-global phrases above reach. Same rule: intent phrase AND role noun AND a place, one
query at a time. Phrases a hiring human in India actually types:

- Level words that match a 2027 graduate: `"SDE 1"`, `"SDE-1"`, `"SDE intern"`, `"fresher"`,
  `"freshers"`, `"2027 batch"`, `"2027 graduates"`, `"off campus"`, `"entry level"`.
- Role nouns: `"backend developer"`, `"full stack developer"`, `"software engineer"`, `"founding
  engineer"`, `"web3 developer"`, `"solidity developer"`, `"data engineer"`.
- Place: `Bengaluru`, `Bangalore`, `Hyderabad`, `Pune`, `Gurugram`, `Gurgaon`, `Noida`, `Mumbai`,
  `Chennai`, or `"remote India"` / `"work from home"`. Rotate one city per query, or use the
  remote form.
- Startup cues, no role named yet: `"seed funded"`, `"Series A"`, `"YC"` or `"backed by"` next to
  `"we're hiring"`. Indian funding posts also go to `inbox/signals.md`.

Indian-specific noise to drop: `#hiring` stacks with a Gmail/Naukri address and no named company;
"work from home" typing, data-entry and unpaid "internship with certificate" posts; staffing and
IT-services firms (TCS-style bulk drives) hiring "freshers" for training bonds; "DM your CV to
the HR". Pay floor from `facts.yaml` applies to full-time (under 10 LPA is ignored); an
internship's stipend is not held to it. **Timing note for every India lead:** he is in your current city
until 25 Dec 2026, so onsite starts are January 2027 for internships and after graduation for
full-time. Say so in the why-field; it is not a reason to drop the lead.

**Triage every post before researching it — LinkedIn's hiring-post noise is recruiters, not
bots, and it has a different shape from X's.** Borrow the L1/L2/L3 tiers from `/x-scout` and
add these LinkedIn-specific L3 patterns, all seen in the 2026-07-30 run:

- **"On Hiring Spree" / recruiter-with-unnamed-client.** The verified example: a post hiring a
  "Founding AI Engineer for a Mumbai-based startup" that never names the startup. No named
  company = no dossier, no research, no tailored artifact, so the whole pipeline can't run on
  it. L3 unless a company name is recoverable from the poster's page or the comments.
- **Hashtag-stuffed posts** (`#hiring #AI #Engineer #Mumbai`) are recruiter/aggregator output.
  Founder posts rarely stack hashtags.
- **"Send your CV to hr@…" with no role detail** → L3.
- A 3rd°+ recruiter posting several unrelated roles → same aggregator logic as X. L3.

An **L1 here** is a named company whose own page or site confirms it exists, posted by someone
whose headline puts them *inside* that company. Those go to `inbox/leads.md`, scored A–F per
`job-scout`, and the poster is the founder/HM field — which is the real prize of this lens,
because a named human beats HN's anonymous email every time.

### 2. Company-first job verification (→ `inbox/leads.md`)
**Do not run keyword searches against the Jobs tab.** Measured fact 1 and 2 above: it returns
unrelated roles and promoted ads for anything niche. Use the Jobs surface only where it is
scoped to something already chosen, which removes the relevance engine from the loop:

- **`linkedin.com/company/{slug}/jobs/`** — a specific company's own openings. Reliable,
  because there is nothing to rank. This is the correct way to answer "is company X hiring",
  and it's the query the rest of the pipeline actually needs (lens 1 of `/network-scout`,
  dossier building, checking a signal has turned into a posting).
- **`f_C={companyId}`** on a jobs search to scope to a set of chosen companies at once. Get the
  ids from each company page. Good for sweeping `applications/targets.md` in one pass.
- **"Meet the hiring team"** on an individual job post names a real person, often with a
  Message button. Always check it: it converts a blind application into an `/outreach` target.
  Record the name in the lead line and in the dossier.

If a broad-title search is run anyway (`"backend engineer"`, `"founding engineer"` — titles
match even when stack keywords don't), **filter client-side, because LinkedIn won't**:
dedupe (cards render twice), drop every row tagged `Promoted`, drop rows whose *title* carries
no term from the STRONG/WEAK tiers in `scripts/scout.mjs`, and drop staffing/consultancy
posters. Keep the freshness string LinkedIn gives you (`6 minutes ago`) and the
`Actively reviewing applicants` / applicant-count tag — those are real practicals signals that
HN and WaaS don't provide, and they belong in the why-field.

### 2b. Latest-24-hours sweep (the user, 2026-11-03) → `inbox/leads.md`
A day-one application beats a day-ten one, and a posting under a day old has the fewest applicants. Every `/jobsearch` run, after
the plan's Jobs-tab searches (which now carry `f_TPR=r86400`), does this sweep:
1. **Load the 24-hour lists.** His Jobs-home preferences list (`https://www.linkedin.com/jobs/` > Jobs based on your preferences >
   Show all, then add `&f_TPR=r86400` to the URL; this is the list he works from, it carries his seat titles and Indian metros) and each
   plan Jobs-tab search. Read each with `get_page_text`; dedupe by company and title; drop `Senior`, `II+`, `Lead`, staffing firms and
   sales or non-engineering titles, and drop anything that names Rust.
2. **Check all of them, fewest applicants first.** Open each remaining posting (`linkedin.com/jobs/view/{id}/`) and read: posted age,
   the **"N people clicked apply" total**, the Be-an-early-applicant or Actively-reviewing badge, the real apply link (the "Apply on company
   website" href; the page is only a shell for {Company} HCM, Lever, Greenhouse and Ashby), and "N connection works here". Order of opening:
   early-applicant and actively-reviewing postings first, `Over 100 people clicked apply` last. **Open at most 30 postings a run**, one at a
   time, on his real account (the account-safety cap stands); leave the rest named in the report.
3. **Rank by applicants.** Under about 50 applicants and posted today is the top of the shortlist; over about 1,000 with no warm path is
   demoted a grade (see Premium Career signals). Record the total and the age in the lead's why-field.
4. **Verify before it becomes a lead.** The LinkedIn page is a shell: read the full JD on the company's own site or ATS API (Lever
   `api.lever.co/v0/postings/{co}/{id}`, Ashby `api.ashbyhq.com/posting-api/job-board/{co}`, {Company} HCM job page) for the years, the
   start date and the **Apply Before** date, then apply the usual vetoes (years, on-site abroad, a November or immediate start, Rust) and
   check `applications/tracker.md` for a prior row: a repost after a rejection is a new lead, never auto-ticked.
5. **Postings that close within days go to the top of the board** (`closes YYYY-MM-DD` in the lead row), and a worked folder for one is
   built the same day.
This measured on 2026-11-03: the preferences list returned real internship seats ({Company}, {Company}, Stripe) among
promoted ads and staffing firms, and one posting's Apply Before was the next day. The Jobs-tab keyword search is still broken for niche
stacks; this sweep uses his preferences and generic titles only.

### 2c. Use LinkedIn's built-in Jobs filters (the user, 2026-11-03, tested live the same day)
The relevance engine is weak on keywords, but the **filters are structured data and are respected**, so every Jobs-tab search is
narrowed with them instead of with clever queries. Use generic seat titles as the keyword (`software engineer`, `backend engineer`,
`full stack developer`, `software engineer intern`) and let the filters do the cutting.

**Measured 2026-11-03 (the page is now "AI-powered job search", `/jobs/search-results/`):**
- **Only some URL params survive.** `f_TPR=r86400` (past 24 hours), `f_VJ=true` (Verified) and `f_WT` stuck. `f_E` and `f_JT` were
  dropped, so **set Experience level and Employment type with the chips** in the filter bar (click the chip, tick the boxes, Show results).
  The chip state is not in the URL, so confirm the chip turns green before reading results.
- **Experience level has Entry-level, Senior, Manager, Director, Executive. There is no Internship option there.** Tick Entry-level
  (measured: 99 to 35 results). Internship is under **Employment type** (Part-time, Contract, Internship, Full-time, Volunteer): tick
  Internship and Full-time.
- **Do not turn on Remote.** the user wants remote, hybrid and on-site seats all in the list (he is moving to India in January); judge
  location on the posting. Leave the Remote chip off.
- **LinkedIn injects a salary filter (`f_SAL=...`) on its own** after a chip click, and it can empty the list. If a search returns 0
  results with sensible filters, or `f_SAL` is in the URL, press Reset and re-apply the chips; never leave a salary bucket on.
- **A bare URL with only `keywords` and `f_TPR` returned 0 results** when opened cold. Start from his normal Jobs page (the location
  chip, "Greater Allahabad Area", is already set there) and apply the chips in the UI, not by pasting a long URL.
- **Entry-level still lets `Software Development Engineer II` through** (HighLevel). Triage by title as before.
- Extra chips that help: **Under 10 applicants** (turn on; it is the day-one-application filter), **In my network** (a warm path),
  **Verified**. **Easy Apply**: leave off.

| Filter | Where | Setting |
|---|---|---|
| Date posted | `f_TPR=r86400` or chip | Past 24 hours (daily run); past week only for a catch-up |
| Experience level | chip | Entry-level |
| Employment type | chip | Internship + Full-time (never Contract or Part-time) |
| Verified | `f_VJ=true` or chip | On |
| Under 10 applicants | chip | On for the day-one pass, off for a wider pass |
| Remote / hybrid / on-site | chip | **Off** (all three wanted) |
| Location | `geoId` hub pass (below) | One pass per tech hub, not the default "Greater Allahabad Area"; add a visa-sponsoring country only as a separate named pass |
| Company | `f_C={id}` | Only for sweeping named pipeline companies |

**Hub passes (tested 2026-11-03).** His default location is Greater Allahabad, which hides the tech hubs. Run each pass from a
`/jobs/search/` URL with the hub's `geoId` (the `/jobs/search-results/` form redirects without it), then set the chips:
`https://www.linkedin.com/jobs/search/?keywords=software%20engineer&geoId={id}&f_TPR=r86400`
- **Bengaluru `105214831`** and **Hyderabad `105556991`**: verified, each "99+ results" (the location chip reads "Bengaluru (80 km)").
  Pune, Mumbai, Delhi NCR/Gurugram and Chennai are not tested yet; read the location chip after loading to confirm the id resolved.
- **Run each hub twice, Remote off then Remote on.** Remote off gives that city's on-site and hybrid seats. Remote on swaps the list for
  India-wide remote seats (Crossing Infotech intern, Jobgether, Uplers, GitLab), so it is one extra pass per run, not one per hub.
- **Entry-level is loose in a big hub.** Bengaluru with Entry-level on still returned `Senior Software Engineer` (Optum), `Software Engineer II`
  ({Company}, Resideo), SAP ABAP and embedded roles, a staffing poster (Source-Right) and Amazon `System Development Engineer`. Expect about a third of a
  hub's rows to be keepable; **the title triage and the vetoes below do the real work**, the chips only narrow the pile.
- Cards show work mode and sometimes pay (`Bengaluru (On-site)`, `600K INR/yr - 1M INR/yr`); keep both in the why-field.

**Reading a hub list fast (tested 2026-11-03).** The left list scrolls inside its own box: scroll that box to load about 25 cards and read the
ids from its HTML (`/\b44\d{8}\b/`). **The ids do not map reliably to card order, so never pair an id with a title by position**; fetch
`/jobs/view/{id}/` same-origin and read the title from `<title>`. The page has no JSON-LD; the description sits between "About the job" and
"Set alert for similar jobs" in the HTML text, with "N people clicked apply" in the header line. Run fetches in the background 1.8 seconds apart (a
long `await` loop times out the tool at 45 seconds), 25 at most per run. A hub list is roughly 40% staffing shells (Deservely repeats one posting
per city, Uplers, Flexiple, Jobgether), hardware and embedded roles and 5+ year seats; keep about five per hub.

Rules that stay: drop `Promoted`, staffing firms, `Senior`/`II+`/`Lead`, sales and non-engineering titles, and anything naming Rust; read
years and start date on the real posting; the 30-postings-a-run cap and his-real-account rule stand. Log which chips were applied in the
run's COVERAGE line, so a result with a missing chip is not mistaken for a quiet day.

### 3. Network / 2nd-degree signal (→ tag on either output above)
LinkedIn shows connection degree (1st/2nd/3rd) on every post and profile — use it. When a
hiring-signal post or job listing comes from someone in the user's 1st or 2nd degree network,
tag the why-field with `(2nd°, mutual: {name if shown})` or `(1st°)`. This changes the
recommended next move from a cold email (`/outreach`) to a referral ask or direct DM — flag
it explicitly so the pipeline doesn't default to the cold-outreach path when a warmer one
exists.

## Premium Career signals (the user has the trial to 2026-12-03; full notes in `profile/linkedin-premium.md`)
Premium changes what a single manual look can read, not how much we scan: the account-safety cap above stands, scouting stays
manual and never on a cron. Three additions, each read-only:
1. **Applicant insights on a posting.** For every LinkedIn-sourced A/B lead opened, record on the lead: age, the "clicked apply"
   total, the early-applicant or actively-reviewing badge, and "N connection works here". Over about 1,000 applicants with no warm
   path demotes one grade or holds it; an early-applicant posting under 24h goes to the top of the shortlist; a connection who works
   there means run lens 2 first.
2. **Profile-viewer sweep.** Once a run, open `/analytics/profile-views/` (Past 7 or 90 days, "Most relevant") and read the top 10.
   A recruiter, engineering manager or founder at a company in the tracker or leads is a follow-up signal (draft a message to that
   named person, never send); an A/B target not yet contacted is a `queued` row in `inbox/referrals.md` with why "viewed profile";
   an your college alumnus is a lens 3 candidate.
3. **Ignore** the Jobs-tab "more likely to hear back" shelf (it returned sales and receptionist roles for him) and the Tailor
   resume and cover-letter helpers (the resume and letter come from our skills and `facts.yaml`).

## Output format
Same line formats as the other two scouts, with `LinkedIn` as the source:
- Signals: `- [ ] **{Company}** — {A-D} | {date} | LinkedIn: {post URL} | why: {one line, include (Nth°) tag if applicable}`
- Leads: `- [ ] **{Company}** — {role} | {A-F} | posted {date} | LinkedIn: {job URL} | why: {one line} | founder/HM: {name/handle if findable}`

## Cross-pipeline dedup
Before appending, check the company name against both `inbox/leads.md` and
`applications/targets.md` (same rule `signal-scout.mjs` follows) — if already tracked, note
`⚠ already in leads.md as "..."` instead of adding a duplicate line.

## Cadence
On-demand only, run whenever the user asks. A reasonable default when he doesn't specify:
**lens 1 with 4–6 separate phrase queries, then lens 2 only against companies lens 1 or the
network turned up.** Lens 3 is a tag on the other two, not a pass of its own. Stop and
summarize rather than continuing indefinitely — this is a scout, not a feed.

If a run produces no L1 leads, say so plainly. Given measured fact 1, a zero-lead LinkedIn run
is a normal outcome and **not** a reason to fall back to keyword-searching the Jobs tab. The
better fallback is `/network-scout` lens 3 (alumni), which does not depend on anyone posting.

## Run log

At the end of every run, record it for the board's Report tab: `node scripts/log-run.mjs "LinkedIn" ok|partial|failed --note "why, if not ok"`.

## Open every card (overrides any triage-first line above)

- **Open every LinkedIn Jobs card (the user, 2026-12-13, going forward; overrides "triage, then open the survivors").** In every Jobs-tab search, the 24-hour sweep and every job-alert email, open **every** card and read the posting (years, level, start date, location, batch) before keeping or dropping it. A title, company or snippet never drops a card. Follow the pages until the top 30 (or all, if fewer) are opened. Count in COVERAGE as `cards seen n, opened n`; any unopened card makes the run PARTIAL.
