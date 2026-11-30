---
name: job-scout
description: Find fresh job postings matching the user's profile from HN Who is Hiring, Work at a Startup, Indeed (MCP), Peerlist/Wellfound (browser), and target companies; score each A–F for fit and write scored leads into inbox/. Use when asked to scout, find jobs, check who's hiring, or refresh leads.
---

# Job Scout

Goal: surface postings *early* (day-one applications convert best) and pre-score them so time
only goes to A/B leads.

## Sources (in order)
1. **HN Who is Hiring** — run `node scripts/scout.mjs` (queries hn.algolia.com for the current
   month's thread + keyword-matched comments). It writes raw hits to `inbox/hn-YYYY-MM-DD.json`.
   On the 1st of a month the new thread may not exist yet; the script falls back to last
   month's, which is still the live one until the new one lands.
2. **HN job stories** — run `node scripts/hn-jobs.mjs`. **A different corpus from source 1,
   not a different view of it:** HN's `tags=job` are the front-page "X (YC W22) Is Hiring"
   posts, which never appear as comments on the monthly thread and post continuously. They
   are also not reliably covered by `/yc-scout` — the public grid caps at ~50 per page, so a
   posting can be HN-promoted and still never surface there. Writes `inbox/hnjobs-*.json`,
   already graded A–F on the same rubric.
3. **Work at a Startup** — fetch https://www.workatastartup.com/companies filtered for
   backend, full-stack and web3 roles (internship and new-grad seats included) (WebFetch; if blocked, note it and ask the user to browse with the
   extension open). Treat WaaS as a *directory of targets* — the real channel is the founder's
   inbox, not the Apply button.
4. **Indeed (MCP)** — use the connected Indeed tools (`mcp__claude_ai_Indeed__search_jobs`,
   `get_job_details`, `get_company_data`; load via ToolSearch if deferred). Run 3–4 targeted
   queries, not one broad one: "backend engineer new grad", "software engineer intern Django",
   "full stack engineer TypeScript Next.js remote", "visa sponsorship software engineer new grad",
   "web scraping engineer", "Solana developer", plus one rotating query from whatever
   framing converted best per learnings.md. `search_jobs` needs a location + country code per
   call: run each query for `location: "remote"` with `country_code: "IN"`, again for `"JP"`
   (your current city, where he is now) and, for the sponsorship-abroad lane, for the developed countries he
   wants (US, GB, CA, DE, SG, AU, AE) with "visa sponsorship" in the query. US-remote listings
   sometimes allow global. Filter hard before scoring: posted ≤7 days,
   remote/India/Japan-friendly or sponsoring a visa, skip staffing-agency reposts (unnamed client = C max,
   same as the Sourcebae rule). Pull `get_company_data` only for hits that survive filtering —
   it feeds stage/size into the normal A–F scoring. Indeed skews big-company/recruiter-mill,
   so expect a low hit rate; it's a supplement for coverage, not the primary channel, and the
   founder's inbox still beats the Apply button wherever a founder is findable.
5. **Peerlist + Wellfound (browser only)** — both 403 plain fetches, so this sub-source runs
   only when the Chrome session is available; skip silently in headless/scripted runs.
   - **Peerlist** (`peerlist.io/jobs`): Indian, dev-native, founders post directly, low
     applicant counts — the best geo/stage fit of any board here. Filter Remote/India, sort
     newest; the browse pages need no login. Read with `get_page_text`, human pace.
   - **Wellfound** (`wellfound.com/jobs`): startup-heavy but noisy, and real filters need
     the user's login. If a logged-in session exists, one search pass for new-grad/intern backend and full-stack
     roles, remote-India; if not logged in, note it and move on rather than fight the wall.
   - Same browser etiquette as linkedin-scout: one search at a time, no scripted bursts, stop
     on any CAPTCHA/verify wall. Score A–F as usual; tag the source (`Peerlist:`/`Wellfound:`)
     and note applicant counts where shown (both display them — a practicals signal).
6. **Target list** — check `applications/targets.md` companies' careers pages for new roles.
7. **Repeat posters** — search past months on hn.algolia.com for companies posting the same
   role monthly = actually growing. Flag these.

## Scoring (A–F) against profile/facts.yaml
- **Stack fit** (does the role touch: Django/Celery/Python, TS/Next.js/React, Node/Express,
  web scraping / data pipelines, Solana/Solidity/Sui? Go, Kubernetes and ML-training do NOT count,
  they are not in `facts.yaml` skills) — weight 35%
- **Stage fit** (seed–Series B, founder still hiring personally) — 25%
- **Story fit** (would ExampleApp / the scraping platform, Solman, Legacy or Example Project be a *directly
  relevant* flex here?) — 25%
- **Practicals** (sponsors a visa to a developed country / remote / India or Japan / new-grad or
  intern seat / posted <7 days ago) — 15%. **Sponsorship abroad is his top priority**, then remote,
  then onsite.
- **Comp tier (when stated), INR LPA equivalent:** 30+ boost a grade; 20-30 neutral; 10-20 neutral;
  under 10 drop a grade (graded, logged, not worked), **full-time only**. Internships use the monthly stipend instead:
  about INR 30k a month and up is not penalised (`internship_stipends` in facts.yaml); clearly below, like INR 10k, is ignored.
  Unstated pay: keep the lead.
- **Seat level:** senior/staff/lead or a stated 3+ years is a wall (he is a 2027 grad with about six
  months professional experience). Drop to D.

A = apply today with full pipeline. B = apply this week. C = only if the week is quiet.
D/F = log and skip.

## Output
Append scored leads to `inbox/leads.md` as:
`- [ ] **{Company}** — {role} | {A-F} | posted {date} | {source+link} | why: {one line} | founder/HM: {name/handle if findable}`

Never auto-apply to anything. Scout ends at a ranked list.
