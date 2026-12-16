# JobOps

A local-first job-search system. This public copy holds no personal data. It finds roles early, builds a tailored
application for each one, and hands it over for review. **Nothing is sent or submitted for
you.** The only exception is the `/autoapply` lane, and it ships in dry-run (see below).

Rules and the full pipeline live in `CLAUDE.md`. Truth about you lives in `profile/facts.yaml`.
This file is the short version.

---

## Set up your copy

1. Fill in `profile/facts.yaml` first. Every skill and check reads it, and a claim that is not traceable to it must never be generated.
2. Put your base resume in `resumes/base.md` (house format: Education, Experience, Projects, Technical Skills, Achievements) and write your voice rules in `profile/voice.md`.
3. Install the board: `cd web && npm install && npm run build && npm start`. Install the TLS client for the scrapers: `pip3 install -r scripts/requirements-tls.txt`.
4. Open Claude Code in this folder and run `/jobsearch`. Your data builds up in `inbox/` and `applications/` (both start empty).
5. The text in `CLAUDE.md`, the skills and script comments carries dated examples from the original author's search. Treat them as design rationale, and edit whatever does not describe your own situation.

This repo contains no personal data. Do not commit your own `inbox/`, `applications/`, `resumes/` or `profile/` after you fill them in.

---

## The idea in one picture

Claude does the mechanical and research work. You do the judgment and the sending.

```mermaid
flowchart TD
  A["Scouts"] --> B["leads.md graded A to F"]
  B --> C["Gates + rank + posting proof"]
  C --> D{"Lane"}
  D -->|A or B| E["Referral ask first"]
  D -->|C| F["C lane dry run"]
  E --> G["Work it: research, resume, letter, pack"]
  G --> H["Two reviewers"]
  H --> I(("You send"))
  F --> I
  I --> J["tracker.md follow-ups"]
  J --> K["learnings.md"]
  K -.-> G
```

Strategy: **fewer, better, warm first.** Work A and B leads only and ask for a referral before applying.

## Lanes

A lane is a route a lead can take. Only two lanes can act on their own, and both ship switched off.

| Lane | Command | For | Sends anything? | Ships |
|---|---|---|---|---|
| Main pipeline | `/jobsearch`, then work it | A and B leads | No, you send | On |
| Referral | `/network-scout`, `/approach` | A named person per job | No, you press Send | On |
| C lane | `/autoapply` | C-grade leads | Only if enabled | Dry run (`profile/autoapply.yaml`) |
| Gig | `/gig-outreach` | Freelance and contract work | One approved message at a time, if enabled | Off (`profile/gig-lane.yaml`) |
| Cold segment | `/cold-outreach` | Startups with no open job | No, drafts only | Off (`profile/segments.yaml`) |

```mermaid
flowchart TD
  L["New lead"] --> P{"Posting opened and proven live?"}
  P -->|No| X["No lead, ask nobody"]
  P -->|Yes| G{"Grade"}
  G -->|A or B| R["Find people who can refer you"]
  R --> S["You send the ask"]
  S --> AP["You apply"]
  G -->|C| C["C lane: fill and draft, stop before Submit"]
  G -->|D or F| N["Drop"]
  AP --> T["Tracker: sent"]
  T -->|7 days silent| U["Follow-up draft"]
  U -->|7 more days| V["Ghosted"]
```

### Scout channels

| Channel | How it reads | Script or skill | Notes |
|---|---|---|---|
| HN thread and job stories | Script | `scout.mjs`, `hn-jobs.mjs` | Bursts early in each month |
| Job boards | Script | `board-scout.mjs` | Crypto, remote, Japan, EU and startup boards |
| Company careers pages | Script | `board-scout.mjs --mnc` | List in `profile/career-sites.json` |
| Intern and new-grad lists | Script | `board-scout.mjs --lists` | No description, so capped at B |
| YC job grid | Script | `yc-scout.mjs` | Public, no login |
| Funding signals | Script | `signal-scout.mjs` | Companies before they post |
| LinkedIn | Your Chrome | `/linkedin-scout` | Manual, read-only |
| Naukri | Your Chrome | `/naukri-scout` | India fresher and remote |
| Work in Finland | Your Chrome | `/finland-scout` | Rotating search terms |
| X | Your Chrome | `/x-scout` | Not part of `/jobsearch` |

## Tools

| Stage | Tool | What it does |
|---|---|---|
| Gate | `scripts/gate.mjs` | Drops dead, senior, walled or unreachable postings |
| Gate | `scripts/posting-guard.mjs` | Flags hidden text and injected instructions in postings |
| Gate | `scripts/verify-posting.mjs` | Proves one specific posting is live before any ask |
| Rank | `scripts/rank-leads.mjs` | One shortlist by grade, deadline, freshness and warm path |
| Research | `/company-research`, `/tech-read` | Dossier; their stack with evidence and two good questions |
| Write | `/tailor-resume`, `/cover-letter`, `/outreach` | Documents from `profile/facts.yaml` only |
| Score | `/ats-score`, `scripts/pack-check.mjs` | ATS score, banned words and claims, PDF text layer |
| Review | `work-reviewer`, `cold-email-critic` | Facts and links; would a person reply |
| Fill | `/apply-pack` + `extension/` | Autofills the form, never clicks submit |
| Memory | `scripts/company-playbook.mjs`, `company-history.mjs` | What each company needs and what happened before |
| Memory | `scripts/referral-ready.mjs` | Companies with people ready, searched for openings |
| State | `scripts/lib/transitions.mjs` | The only writer of leads, tracker and signals; has Undo |
| Track | `scripts/followups.mjs`, `analytics.mjs` | Overdue touches; what converts |

```mermaid
flowchart LR
  subgraph Stores
    L["inbox/leads.md"]
    R["inbox/referrals.md"]
    A["applications/ folders"]
    T["applications/tracker.md"]
  end
  L --> S["scripts/lib/state.mjs"]
  R --> S
  A --> S
  T --> S["scripts/lib/state.mjs"]
  S --> B["Board"]
  S --> F["followups"]
  S --> N["analytics"]
  B -->|moves| M["transitions.mjs"]
  M --> L
  M --> T
```

## What runs the show

| Thing | What it does |
|---|---|
| `/jobsearch` | The whole search in one command: follow-ups, every scout, gates, ranked shortlist, browser channels, working the top leads, replies, board, checks. Nothing is sent. |
| The **board** (`cd web && npm start`, http://127.0.0.1:7778) | Where you work. Drafts, Follow-ups, New leads, Lower grades, Applied, Passed, Work now, Ideas and Analytics, on one engine that moves jobs safely. See "The board" below. |
| The old board (`node scripts/actions.mjs`, port 7777) | Still carries what is not ported yet: the ask bar, emails as copy boxes, the creative panel, and the Referrals, Network and Signals tabs. |
| `/go-live` | Run once in a Claude Code session. It starts a watcher so the board's **Work it** reaches that session at once; with no session listening, Work it queues for the next one. The sidebar says which. |
| `/check-replies` | Sweeps both Gmail inboxes for replies and rejections, updates the tracker, drafts answers. Read-only on mail. |

## The pipeline for one lead

1. **Scout.** `scout-all.mjs` runs the scriptable sources (HN, YC, job boards, careers pages, intern lists, funding signals) in about 40 seconds. `/linkedin-scout`, `/naukri-scout`, `/finland-scout` and `/network-scout` cover the browser channels.
2. **Gate and rank.** `gate.mjs` drops dead, senior, walled or unreachable postings. `rank-leads.mjs` makes one shortlist. `posting-guard.mjs` strips hidden text from third-party postings.
3. **Work it.** `/company-research`, then `/tech-read` (their stack, with evidence, and two questions only an internals reader would ask), `/tailor-resume` (loops with `/ats-score` until 80+), `/cover-letter`, `/outreach`, `/apply-pack`.
4. **Referral route.** Every worked job gets a named person who could refer the user, with the ask drafted in `outreach.md`. Alumni of your college come first.
5. **Review.** Two subagents check the folder before it is called done:
   - `work-reviewer` re-fetches the posting, checks addresses, links, claims against `facts.yaml`, and the resume PDF as an ATS reads it. Writes `review.md` (PASS / FIX / BLOCK).
   - `cold-email-critic` reads each outbound message as a senior engineer would and returns SEND / REWRITE / DO NOT SEND. A hook runs `scripts/email-smell.mjs` after every email-file edit as the instant first layer.
6. **Send.** You open the board card, copy or **Open in Gmail**, edit in your words, send. The extension autofills forms from `pack.json` and never clicks submit.
7. **Log.** `/outcome` writes the tracker row. Silence for 7 days means a follow-up draft; two touches max, then `ghosted`.

## The board (Next.js, `web/`)

Start it with `cd web && npm install && npm run build && npm start`, then open http://127.0.0.1:7778. It is a local app: it reads and writes the files in this repo, and nothing leaves your machine.

| Page | What it is for |
|---|---|
| **Drafts** | Worked jobs waiting on you. Open one to see what is in its folder (dossier, resume, cover letter, outreach), the people who can refer you, and Gmail links. **Pass**, or **Proceed** to get the next steps: ask for a referral, check the folder, send, **Mark sent**. |
| **Follow-ups** | A touch you owe on something already sent. Two touches at most, then mark it ghosted. |
| **New leads**, **Lower grades** | Undecided postings, one row per posting. **Work it** puts the job in Drafts and hands the work to Claude; **Pass** drops it. Open a row to see who could refer you. |
| **Applied**, **Passed** | The record. An applied row opens its Gmail drafts, sent thread and replies. A passed row has **Undo**. |
| **Work now** | What needs your hands today, ranked, with a **Copy now** button on each person you should message. It only reads. |
| **Ideas** | A notes planner for things that are not a job: Idea, Planned, Doing, Done. Add with `#tags` and `by 2026-12-01`. |
| **Analytics** | A written report with graphs: how the total grew, sends per day, sent against answered by week, lead supply, a calendar of busy days, who answers by channel, grade and framing, how fast, scout health. |

Keys: `j` and `k` move, `Enter` opens, `w` works a lead, `p` passes, `s` marks sent (after Proceed), `g` opens Gmail, `/` searches, `n` adds an idea.

**Why moves stop going wrong.** Every write to `leads.md`, `tracker.md` and `signals.md` goes through one tested engine, `scripts/lib/transitions.mjs`: exact company matching (two candidates is an error that lists them, never a guess), a table of allowed moves, one lock, all-or-nothing writes, and a journal so **Undo** restores the exact text and refuses if a line was edited by hand. `mark-processed.mjs` and the old board call it too, so there is one rule everywhere. The page only draws what the logic in `scripts/lib/` decides.

**Does it need `/go-live`?** Only for Work it to start the work immediately. Without a listening session the job still moves to Drafts and the request waits for the next session. Gmail links open prefilled drafts and never send: applications go out from `/u/0`, replies are read on `/u/2`.

Run the tests with:

```
node --test scripts/lib/transitions.test.mjs scripts/lib/transitions.work.test.mjs \
  scripts/lib/transitions.fuzz.test.mjs scripts/lib/jobflow.test.mjs \
  scripts/lib/referral-match.test.mjs scripts/lib/nextsteps.test.mjs scripts/lib/board-logic.test.mjs \
  scripts/lib/ideas.test.mjs scripts/lib/worknow-board.test.mjs scripts/lib/analytics-contract.test.mjs \
  web/lib/chartmath.test.ts
```

The fuzz test applies thousands of random moves, checks the files stay well formed and agree, and undoes them all back to the original bytes.

## Daily use

```
cd ~/Downloads/job-ops && claude
```

1. Say `/jobsearch` (or `./jobsearch` from a shell for the headless version).
2. Open the board (`cd web && npm start`). Check **Work now** first, then referrals, then the Drafts tab.
3. Send what you approve. Tell Claude what happened, or tick the card.
4. Every two weeks, the **Analytics** page decides where the next two weeks of effort go.

## Rules worth knowing

- **Truth:** nothing goes out that is not traceable to `profile/facts.yaml` or `profile/stories.md`. `banned_claims` lists numbers you cannot defend.
- **Voice:** plain English, short sentences, no em dashes, no "passionate/leverage/thrilled". Indian companies get the formal register (`Dear {Name},` ... `Regards,`). See `profile/voice.md`.
- **Sell yourself:** credentials first, a first-month deliverable, a specific ask. No apologies, no volunteered gaps.
- **Changes apply going forward.** A new rule never triggers a rewrite of old resumes or letters.

## Keeping it honest

| Command | Checks |
|---|---|
| `node scripts/followups.mjs` | Overdue follow-ups; run at session start |
| `node scripts/reconcile.mjs` | Where the four stores (leads, folders, tracker, issues) disagree |
| `node scripts/consistency.mjs` | Board matches disk; headline numbers are trustworthy |
| `node scripts/pack-check.mjs {slug}` | One pack: banned words, claims, PDF text layer and layout |
| `node scripts/lint-skills.mjs` | Skill files and script paths |
| `node --test scripts/lib/transitions*.test.mjs` | The move engine, including the random-use test. See "The board" for the full list. |
| `node scripts/backup.mjs [--commit]` | Commits only `applications/`, `inbox/`, `resumes/`; lists what it leaves |

## Layout

```
job-ops/
├── CLAUDE.md          pipeline rules, read by every session
├── profile/           facts.yaml (truth) · stories.md · voice.md · outreach-playbook.md · learnings.md
├── .claude/
│   ├── skills/        one folder per slash command
│   ├── agents/        work-reviewer · cold-email-critic · naukri-reviewer · naukri-verifier
│   └── settings.json  hook: email-smell check after every email-file edit
├── scripts/           scouts, gates, old board, checks, PDF builders (lib/ holds the shared logic and its tests)
├── web/               the Next.js board: pages, API routes and charts (the rules live in scripts/lib/)
├── inbox/             leads, signals, referrals, network, ideas.json, the move journal, run logs
├── applications/      tracker.md + one folder per company (dossier, resume, letter, outreach, pack, review)
├── resumes/           base.md and the reference PDF
├── naukri/            section-by-section profile reviews and verifications
├── extension/         Chrome autofill from pack.json; never submits
└── gh-tools/          GitHub layer: recon, pr-wedge, profile-audit, notify
```

## Setup (once)

1. Fill `profile/facts.yaml`; skim `stories.md` and `voice.md`. Everything generated inherits from these.
2. `node scripts/scout.mjs` to confirm Node works.
3. `pip3 install -r scripts/requirements-tls.txt` for the scraper client.
4. Load `extension/` unpacked at `chrome://extensions` (Developer mode).
5. `cd web && npm install && npm run build` once, then `npm start` whenever you want the board.

## What it will never do

Mass-apply, auto-send, auto-submit, or invent a fact. The constraint is the strategy:
template-smell gets rejected fast, and a person editing the last ten minutes is what gets replies.
