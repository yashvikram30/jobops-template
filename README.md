# JobOps

A local-first job-search system, shipped here as a template. It finds roles early, builds a tailored
application for each one, and hands it over for review. **Nothing is sent or submitted for
you.** The only exception is the `/autoapply` lane, and it ships in dry-run (see below).

Rules and the full pipeline live in `CLAUDE.md`. Truth about you lives in `profile/facts.yaml`.
This file is the short version.

---

## Use this template

1. Fill in `profile/facts.yaml` first. Every skill and check reads it, and a claim that is not traceable to it must never be generated.
2. Put your base resume in `resumes/base.md` (house format: Education, Experience, Projects, Technical Skills, Achievements) and write your voice rules in `profile/voice.md`.
3. Install the board: `cd web && npm install && npm run build && npm start`. Install the TLS client for the scrapers: `pip3 install -r scripts/requirements-tls.txt`.
4. Open Claude Code in this folder and run `/jobsearch`. Your data builds up in `inbox/` and `applications/` (both start empty).
5. The text in `CLAUDE.md`, the skills and script comments carries dated examples from the original author's search. Treat them as design rationale, and edit whatever does not describe your own situation.

This repo contains no personal data. Do not commit your own `inbox/`, `applications/`, `resumes/` or `profile/` after you fill them in.

---

## The idea in one picture

Claude does the mechanical and research work. You do the judgment and the sending.

```
 FIND          scouts  →  inbox/leads.md (graded A–F)  +  the board
 WARM FIRST    referrals / alumni asks  →  inbox/referrals.md  (before any application)
 WORK IT       research → tech-read → resume → cover letter → outreach → pack
 CHECK         work-reviewer (facts, links, ATS)  +  cold-email-critic (would a person reply?)
 YOU           read it, edit it, send it, click submit
 LEARN         /outcome → tracker + profile/learnings.md → feeds the next application
```

Strategy since 2026-10-29: **fewer, better, warm first.** Work A/B leads only, ask for a
referral before applying, and prefer seats that start in January 2027 or later.

---

## What runs the show

| Thing | What it does |
|---|---|
| `/jobsearch` | The whole search in one command: follow-ups, every scout, gates, ranked shortlist, browser channels, working the top leads, replies, board, checks. Nothing is sent. |
| The **board** (`cd web && npm start`, http://127.0.0.1:7778) | Where you work. Drafts, Follow-ups, New leads, Lower grades, Applied, Passed, Work now, Ideas and Analytics, on one engine that moves jobs safely. See "The board" below. |
| The old board (`node scripts/actions.mjs`, port 7777) | Still carries what is not ported yet: the ask bar, emails as copy boxes, the creative panel, and the Referrals, Network and Signals tabs. |
| `/go-live` | Run once in a Claude Code session. It starts a watcher so the board's **Work it** reaches that session at once; with no session listening, Work it queues for the next one. The sidebar says which. |
| `/check-replies` | Sweeps both Gmail inboxes for replies and rejections, updates the tracker, drafts answers. Read-only on mail. |

## The pipeline for one lead

1. **Scout.** `scout-all.mjs` runs the scriptable sources (HN, YC, job boards, careers pages, intern lists, funding signals) in about 40 seconds. `/x-scout`, `/linkedin-scout` and `/network-scout` cover the browser channels.
2. **Gate and rank.** `gate.mjs` drops dead, senior, walled or unreachable postings. `rank-leads.mjs` makes one shortlist. `posting-guard.mjs` strips hidden text from third-party postings.
3. **Work it.** `/company-research`, then `/tech-read` (their stack, with evidence, and two questions only an internals reader would ask), `/tailor-resume` (loops with `/ats-score` until 80+), `/cover-letter`, `/outreach`, `/apply-pack`.
4. **Referral route.** Every worked job gets a named person who could refer the user, with the ask drafted in `outreach.md`. your college alumni come first.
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

## The other lanes

- **Cold segment** (`/cold-outreach`): up to 3 targets per run, each with one real artifact made for that person (a short video, a handwritten note, an annotated one-pager). No artifact, no message.
- **C lane** (`/autoapply`): cheap handling for C-grade leads. **Dry-run** until `profile/autoapply.yaml` says `enabled: true`. It never messages a named human; those stay drafts.
- **Referrals tab**: reads `inbox/referrals.md` through `scripts/lib/referrals.mjs`. Each person is one line with a state (`queued`, `invite-sent`, `ask-sent`, `replied`, ...). Advance the state when you send something.

---

## Daily use

```
cd ~/Downloads/job-ops && claude
```

1. Say `/jobsearch` (or `./jobsearch` from a shell for the headless version).
2. Open the board (`cd web && npm start`). Check **Work now** first, then referrals, then the Drafts tab.
3. Send what you approve. Tell Claude what happened, or tick the card.
4. Every two weeks, the **Analytics** page decides where the next two weeks of effort go.

## Rules worth knowing

- **Truth:** nothing goes out that is not traceable to `profile/facts.yaml` or `profile/stories.md`. `banned_claims` lists numbers he cannot defend. No Rust anywhere.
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
