# Channel strategies — sources probed, and what to do about them

Candidate lead sources that do not fit one skill's file. Each line records what was measured, so the
next session does not re-probe. Probed 2026-10-01 from the user's machine with the honest JobOps user-agent.

## Wired in (`scripts/board-scout.mjs`)
- **tokyodev.com**: public listing HTML, ~140 Japan jobs, robots.txt allows `/jobs`. Tags carry salary,
  "Apply from abroad", Japanese level, remote.
- **japan-dev.com**: the landing page server-renders the ~60 newest jobs as Nuxt data, with
  `sponsors_visas`, seniority, internship flag and salary. `?page=2` is ignored and tag routes 404, so
  it is a "newest 60" source. Its sitemap lists ~290 job URLs if a fuller crawl is ever wanted.
- **wellfound.com** (ex-AngelList Talent): clean `/role/...` pages answer 200 with the Next.js data. The
  July 2026 note said plain fetches 403'd, so treat it as fragile.
- **arbeitnow.com**: public JSON API, ~300 English-language tech jobs across Germany, Switzerland, France
  and the UK. Its `visa_sponsorship` filter is a no-op (315 of 326 returned).

## Company careers pages (`--mnc`, `scripts/lib/careers.mjs`, list in `profile/career-sites.json`)
Probed 2026-10-01. **Workday** answers unauthenticated for Intel, PwC, NVIDIA, Salesforce, Adobe,
Mastercard and HP; Dell, Walmart, Deloitte and Cognizant returned 422 or 403 (wrong site name, or a bot
wall), and {Company} returned 0. **Amazon's** `search.json` is public. **Greenhouse / Lever / Ashby**
answer for the ~22 product companies in the list. `apply.workable.com` and SmartRecruiters were not probed.

## Decided against, with the reason
- **Japan Dev's Meilisearch backend.** Its search key is embedded in their JavaScript. It is a credential
  shipped to browsers, not a public API, and an automated query with it was blocked in this session.
  Reading only the page's own rendered payload gets the newest 60 without it. Do not use the key.
- **Cognizant, Accenture, Deloitte, Infosys careers sites**: 403 to a plain fetch (Cognizant confirmed).
  These are bot-walled, so the scout leaves them out rather than spoofing a browser. Reach them through
  `/linkedin-scout`, or add a Workday board to `profile/career-sites.json` if one turns up.
- **Peerlist**: 403 to a plain fetch. Browser only (`/job-scout` step 5).
- **Relocate.me** (visa-sponsored moves, a strong fit for the sponsorship priority): client-rendered, no
  feed found. Next step if pursued is a browser-based pass, not `fetch()`.
- **Levels.fyi jobs, LinkedIn Jobs search**: return a 200 shell to a plain fetch; LinkedIn's Jobs tab is
  also measured broken for niche stacks (see `/linkedin-scout`).
- **Naukri** (probed 2026-10-13, tested live in the user's session): the search API answers `406 recaptcha required`
  to a plain request, so it is not scriptable and the captcha is not to be worked around. It is a **browser
  channel**: `/naukri-scout`. URL filters (`experience=0`, `jobAge`, `wfhType=2` remote, `qbusinessSize`) and
  per-keyword volumes are in that skill. It carries no internships.
- **remote3.co**: no API (404). **web3.career**: the API URL returns an HTML page.

## Worth adding later if the current set saturates
- **Jobicy** (`https://jobicy.com/api/v2/remote-jobs`) and **Working Nomads**
  (`https://www.workingnomads.com/api/exposed_jobs/`): public JSON remote aggregators, both answered 200.
  Mostly overlap with RemoteOK and Remotive.
- A **visa-sponsorship target list**: the highest-yield channel for the sponsorship priority is a
  hand-picked list of companies that sponsor, checked via their own careers pages. See
  `applications/targets.md` (empty, waiting on the user).

## HTTP client: TLS fingerprint and failure ladder (decided by the user, 2026-10-13)

All scriptable scouts fetch through `scripts/lib/http.mjs` (`tlsFetch`). It sends a Chrome TLS / HTTP2
fingerprint via `curl_cffi` (worker `scripts/lib/tls_worker.py`, install
`pip3 install -r scripts/requirements-tls.txt`; pattern from his `example-scraper` repo, branch
`curl-cffi`). This replaces the earlier rule "never spoof a browser" for **public, unauthenticated**
endpoints only. What did not change: no captcha solving, no credentials or cookies, no logged-in
sessions, and a surviving 403/429 or challenge page is a stop.

The ladder on a failing request: wait for the host's turn, classify (ok / empty / blocked / error), back
off on 5xx and empty, honour `Retry-After` on a 429 then cool the host, retry a 403 once on another
profile (chrome, safari, firefox), try an alternate URL from `profile/http-policy.json`, then serve the
last good copy flagged `stale`, then report the source down. **What was deliberately left out:** random
User-Agent rotation (a Chrome handshake with a Firefox UA is a mismatch, which is worse), fake referers,
proxies (nothing here blocks by IP today; add one only when a source walls us), cookie harvesting and
captcha-solving services. `stack-probe.mjs` stays on plain fetch: it fingerprints a company's stack
from response headers, and a Chrome handshake would change what an edge returns. `JOBOPS_TLS=off` and
`JOBOPS_STALE=off` revert either half.

Measured 2026-10-13: Node's handshake is HTTP/1.1 with one JA3, the worker is h2 with a Chrome JA3, and
every probed source answered 200 to both that day (TokyoDev's earlier 403 was intermittent). The gain
shows only when a wall is up; the ladder is protection for the intermittent case, not a new source.
Internshala was rejected as a source by the user (2026-10-13).
