---
name: board-scout
description: Scout job boards: crypto and remote-first (cryptocurrencyjobs.co, RemoteOK, Remotive, Himalayas, WeWorkRemotely), Japan (TokyoDev, Japan Dev), startups (Wellfound, ex-AngelList) and Germany/EU (Arbeitnow) — the channel where web3 roles sit (his secondary lane: Solana, Solidity, Sui projects) and where remote is the default rather than a concession. Use when asked to check crypto jobs, web3 jobs, remote boards, or run the board scout.
---

> **Tenth source (2026-10-22): freehire.me**, `node scripts/board-scout.mjs --agg`. A keyless JSON API over ~50 ATS platforms (idea and
> endpoint from MadsLorentzen/ai-job-search, MIT). Eight queries: India junior / intern / fresher / full-stack / ML, and remote-worldwide junior /
> intern / backend, posted in the last 7 to 14 days. Facets are `countries` (lowercase ISO; `country=` is silently ignored), `regions`, `work_mode`,
> `seniority`, `category`. Postings asking for 3+ years are dropped in the script. Best effort, no SLA; a failure is skipped, never fatal. Many rows
> are Naukri or Telegram reposts, so open the real posting before a lead is promoted.

# Board Scout

The channel added on 2026-07-30 after the pipeline audit. The finding that produced it:

> 178 leads scouted, **138 from a single source** (HN Who is Hiring). 74% graded D/F, and
> geography was a factor in 58% of those. The pipeline wasn't underperforming — it was
> pointed at a market the user mostly can't be hired into.

Two kinds of source HN is not:

- **crypto** — where his web3 projects are pitchable: Solana/Anchor programs, Legacy (Solidity,
  Foundry, an identity check), Example Web3 Project and example-sdk (Sui), and two hackathon placements. This is his
  *secondary* lane (backend / full-stack / data-infra is primary), so crypto leads are graded
  normally and the board gets only a small bonus. It is also an industry where remote-first is the
  norm, not a concession.
- **remote-first** — boards where "can this person actually take the job" is a **structured
  field** (Himalayas' `locationRestrictions`, Remotive's `candidate_required_location`)
  instead of something you discover in paragraph six of a JD.

## Run it

```
node scripts/board-scout.mjs              # all sources
node scripts/board-scout.mjs --crypto     # crypto-native only
node scripts/board-scout.mjs --remote     # remote-first only
node scripts/board-scout.mjs --all        # keep geo-blocked postings, for auditing the filter
node scripts/board-scout.mjs --ignore-seen
```

Writes `inbox/boards-{date}.json`. Dedups via `inbox/.board-seen.json`.

## What the script does and does not decide

It is **mechanical only**, exactly like `yc-scout.mjs`. It filters and scores; you do the
judgment pass. Specifically it:

- drops anything whose title isn't an engineering role (`ENG_HINT` must match, `NON_ENG` must
  not) — these are general boards, so most of what they return is PM/design/sales
- drops postings older than 30 days
- requires 1 strong or 2 weak profile keywords, matched on **word boundaries** via
  `lib/keywords.mjs`
- runs `lib/reachability.mjs` and drops `blocked`, keeping `open` and `unknown`
- scores stack 35 / story 25 / stage 25 / practicals 15 and grades A–F

## Doing the judgment pass

Read the JSON and write real leads into `inbox/leads.md` in the standard format, source
`board:` plus the board name. The script's grade is a **hypothesis** and is routinely wrong
both ways:

- A senior-titled role on a reachable board can still be worth a C line rather than a drop —
  `senior` in a title is often aspirational at a 10-person company.
- A script B from a general board with a vague JD is usually a C or D once you read it.
- A crypto-native posting with a founding seat and no years bar can outrank its score.

**Three things to verify before grading anything A or B:**

1. **Open the posting.** RSS descriptions truncate, and the wall is usually in the body.
2. **Check reachability by hand.** `unknown` means nothing was stated — that is a question to
   ask, never a reject. `open` from a structured field is trustworthy; `open` inferred from
   prose deserves a look.
3. **Dedup** against `inbox/leads.md`, `inbox/signals.md` and `applications/targets.md`. These
   boards syndicate heavily and repost roles already found on HN or YC. If it's tracked, write
   `⚠ already in leads.md as "..."` and stop.

## Known source quirks

| Source | Quirk |
|---|---|
| `cryptocurrencyjobs.co` | RSS only. Title is `"{Role} at {Company}"`; the geo wording lives in the description. |
| `remoteok.com` | General board with crypto tags, **not** a crypto board — it gets no crypto score bonus. Location is a city string, so reachability reads prose. Descriptions contain a "mention the word X" anti-scraper token; ignore it. |
| `remotive.com` | `candidate_required_location` is a comma-separated region list, parsed as structured restrictions. |
| `himalayas.app` | The best source in the set: real `locationRestrictions` and `seniority` arrays. |
| `weworkremotely.com` | RSS. Title is `"{Company}: {Role}"`. Description is HTML with the HQ in it. |

A source that 404s or rate-limits is reported and skipped, never fatal. If one stays dead
across runs, say so — a silently dead board looks identical to a quiet market.

## The Japan, startup and EU sources (added 2026-10-01)

| Source | `--flag` | What it gives | How it is read |
|---|---|---|---|
| **tokyodev.com** | `--japan` | ~140 Japan jobs with salary, "Apply from abroad", Japanese level, remote | public listing HTML, robots.txt allows |
| **japan-dev.com** | `--japan` | the ~60 newest jobs with `sponsors_visas`, seniority, internship flag, salary | the page's own server-rendered data; **only the landing page, never the Meilisearch key in their JS** |
| **wellfound.com** (ex-AngelList Talent) | `--startup` | startup roles, India / Japan / remote role pages, years-of-experience minimum | clean `/role/...` pages only, one request each, 1s apart |
| **arbeitnow.com** | `--eu` | ~300 English-language tech jobs in Germany / EU | public JSON API. Its `visa_sponsorship` filter is a no-op, so it is not treated as a sponsorship signal |

Rules that are specific to the user and easy to get wrong:
- **Japan is NOT an open location.** A Japan seat needs a sponsorship signal. A Japan role is
  reachable only with a sponsorship or "apply from abroad" signal (TokyoDev tag, Japan Dev
  `sponsors_visas_yes`), or if it is remote. A role needing business-level Japanese is blocked
  outright (`LANG_WALL` in `lib/reachability.mjs`).
- **Comp tiers** are scored from stated pay converted at a rough JPY→INR rate (Japan sources only,
  the others do not state pay reliably). Japanese salaries land in the top tier at typical ranges.
- **Wellfound is the fragile one.** the original author's notes recorded 403s in July; on 2026-10-01 clean role pages
  answered 200. If it starts returning a bot wall the source prints "unreachable" and the run
  continues. **Do not spoof a browser or work around a wall.** Use the browser path in
  `/job-scout` step 5 instead.
- **Sources that were probed and not wired in** are recorded in `profile/channel-strategies.md`.

## Community intern / new-grad lists (`--lists`, added 2026-10-13)

`node scripts/board-scout.mjs --lists` reads three GitHub-hosted lists as raw data, about 10 seconds:
`speedyapply/2027-SWE-College-Jobs` (`INTERN_INTL.md` and `NEW_GRAD_INTL.md` markdown tables, the only
full-time list), `SuryaHarikrishnan/2027-internship-tracker` (`data/listings.json`) and
`zshah101/Automated-List-Of-Summer-2027-...` (`data/internships.csv`). Writes `inbox/lists-DATE.json`
(its own channel in `scout-yield`) and runs as its own step in `scout-all`. Adapters are in
`scripts/lib/intern-lists.mjs`; the same posting in two lists is one lead (canonical apply URL).

- **They are lists, not boards: no JD.** Rows are `titleOnly`, skip the keyword gate, and **cap at B**
  ("stack unknown, read the posting"). The judgment pass reads the apply URL before promoting one.
- **US-only rows are dropped** unless the list itself says "Offers Sponsorship" (`--include-us` keeps
  them). A US internship runs on a student's CPT / J-1, which the user does not have. Measured 2026-10-13:
  682 of 1,298 non-stale rows dropped on this alone.
- **The yield is the India and international slice**: 54 India rows on day one (Bengaluru, Hyderabad,
  Pune, including SDE I full-time roles from the new-grad file) plus EU / UK / Singapore / Canada.
- Stale (>30d) rows are dropped like every other board. Not wired: the repos' USA-only files.
- **Naukri is not a list and not scriptable**: its search API answers `recaptcha required` (406) to a
  plain request. Do not work around it. It stays a browser channel (see `profile/channel-strategies.md`).

## Company careers pages (`--mnc`, added 2026-10-01)

`node scripts/board-scout.mjs --mnc` reads ~30 companies' own careers pages through their hiring
system's public endpoint, about 40 seconds. It writes `inbox/careers-DATE.json` (its own channel in
`scout-yield`) and runs as its own step in `scout-all`. The list is **`profile/career-sites.json`**, which
the user can edit: add a line to add a company.

| System | Companies in the starter list |
|---|---|
| **Workday** | Intel, PwC (experienced and campus sites), NVIDIA, Salesforce, Adobe, Mastercard, HP |
| **Amazon's portal** | Amazon |
| **Greenhouse** | Stripe, Databricks, Cloudflare, MongoDB, Datadog, Coinbase, Figma, Airbnb, Twilio, Elastic, GitLab, Okta, Pinterest, Reddit |
| **Lever / Ashby** | Palantir, Spotify / Ramp, Notion, OpenAI, Supabase, Replit |

Flags: `--abroad` widens Workday and Amazon to the US, UK, Canada, Germany, Singapore and so on (a
posting still needs a sponsorship signal to count as reachable), and `--company Intel` runs one company.

Things that are easy to get wrong:
- **Workday filters by location facet, and facets are ANDed.** Apply exactly one location group per
  tenant (`lib/careers.mjs` prefers the country-level one). Sending both "India" and "Remote India"
  matched almost nothing.
- **Amazon's `loc_query` is fuzzy.** A search for India returns Poland and Seattle too, so the country
  code is checked on each result.
- **A zero is not always a bug.** PwC's Global Experienced tenant has no India or Japan locations at all;
  Salesforce's India results are mostly architects and consultants, which the title filter removes.
- **Cognizant, Accenture, Deloitte and Infosys are not in the list** because they sit behind a bot wall
  (403) or need a login. The scout does not work around a wall. Use `/linkedin-scout`, or add their
  Workday or Greenhouse board to the list if one exists.
- **Level filtering is title-based.** "Engineer III / SDE 3" and up is filtered out, "Engineer II / SDE 2"
  is graded down 15 (about 2-4 years), and a stated years bar above 2 is a wall.
- **A big company listing is not a visa offer.** Most of these postings say nothing about sponsorship, so
  abroad roles stay `unknown` (kept, not boosted).

## Related

`all-scouts` · `job-scout` · `yc-scout` · `lib/reachability.mjs` · `lib/keywords.mjs`
