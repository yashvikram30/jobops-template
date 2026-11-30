---
name: go-live
description: Attach this Claude session to the JobOps control centre so its buttons dispatch real work into this conversation. Use when the user says "go live", "listen to the board", "take the board", "control centre", or asks why the board's Work-it button says "queued" instead of doing something.
---

# Go Live

Makes this session the one the control centre talks to. Until a session does this, **Work it**
only queues into `inbox/intents.json` for the next session, and the ask boxes are disabled and
say so — deliberately, because a button that silently does nothing is worse than no button.

## What is actually happening

`scripts/actions.mjs` serves the board and writes button presses to `control/queue.json`. A node
server has no channel into a running Claude session, which is the entire reason the board could
only ever say "queued — Claude picks it up next session". The session opens the channel from its
side: a **persistent Monitor** over `scripts/watch-queue.mjs`, whose stdout lines arrive here as
events. That same watcher writes the heartbeat the board's LIVE pill reads. Kill this session and
the watcher dies with it, the beat goes stale in 30s, and every Claude-backed control disables
itself. The absence is the signal, so nothing has to remember to clean up.

Ported from hack-ops' command centre, where the mechanism was proven first.

## Going live

1. Register, then arm, in this order:

   ```
   node scripts/actions.mjs live --note "<one line on what this session is for>"
   ```

   Then arm the watcher with the **Monitor** tool, `persistent: true`:

   - `command`: `node scripts/watch-queue.mjs`
   - `description`: `JobOps control centre queue`

   `persistent: true` is not optional. A timeout means the board goes dark mid-session with no
   warning, which is exactly the failure this mechanism exists to prevent.

2. Start the board if it is not already up (it is a server, so background it):

   ```
   node scripts/actions.mjs --no-open      # run_in_background: true
   ```

   Tell the user the URL: http://localhost:7777

3. Drain anything already waiting: `node scripts/actions.mjs next`. Presses made while nothing
   was listening were refused outright, but a session that died mid-command leaves real work
   behind, and `inbox/intents.json` may hold Work-it presses from the fallback path — handle
   those per the session-start routine in `CLAUDE.md`.

## Handling a command

Every Monitor event looks like:

```
CMD c1a2b3c4 :: work AO (Agent Orchestrator)
CMD d5e6f7g8 :: /tech-read ao-agents
CMD h9i0j1k2 :: ask AO (Agent Orchestrator) :: is the Go share real or vendored deps
```

For each one, in order:

1. **`node scripts/actions.mjs claim <id>` before the work, not after.** The board turns the
   card blue and the user can see you picked it up. A command that sits `pending` while you work
   looks identical to one you never saw.
2. Do the work:
   - **`work <Company>`** is the user assigning a lead. Run the pipeline for it as if he had typed
     "work X" in chat: `/company-research` → `/tech-read` → `/tailor-resume` → `/outreach`, to
     whatever depth the grade earns. **A-grade gets the video offered.**
   - **`/skill args`** is a slash command. Invoke that skill exactly as written.
   - **Finish a `work` press the same way every time:** write the pack, run `node scripts/pack-check.mjs {slug}`
     and fix its errors, record any doubt or extra link in `inbox/card-meta.json` (never hand-write a card in
     `actions.json`), then `node scripts/consistency.mjs --quiet`. The board builds the card from the folder.
   - **Find a referral route for every job you work (the user, 2026-10-29; at least three people at once, listed under the job's heading in `inbox/referrals.md`, the user 2026-11-06).** A LinkedIn profile (alumni first) or other
     public place where a person could refer him, with the URL and a drafted ask under `## Referral route` in
     `outreach.md`, logged in `inbox/referrals.md`. If none exists, say so; never invent one. See `CLAUDE.md`.
   - **Run the `cold-email-critic` the moment an email is written (the user, 2026-10-27).** The hook in `.claude/settings.json` prompts it
     after a Write or Edit of `outreach.md` or `cover-letter.md`; if you wrote the file through a shell command, run
     `node scripts/email-smell.mjs {file}` and spawn the critic (`subagent_type: cold-email-critic`; if it is not registered,
     `general-purpose` with `model: sonnet` told to read `.claude/agents/cold-email-critic.md`). Rewrite until it says SEND.
   - **Then run the reviewer, every time (the user, 2026-10-27).** Before `done`, spawn the `work-reviewer` subagent (Haiku,
     `.claude/agents/work-reviewer.md`) on the folder: `Agent` with `subagent_type: work-reviewer`, prompt "Review the worked
     application with slug `{slug}`". If that agent type is not registered in this session, use `subagent_type: general-purpose`,
     `model: haiku`, and tell it to read `.claude/agents/work-reviewer.md` and follow it. It re-fetches the posting, checks every
     address, link and claim, checks that `resume.pdf` parses and scores it against the live posting (bar 80), and reads every
     outbound email for register and for trivial or odd questions. It writes `applications/{slug}/review.md`. **Read it and
     verify it yourself**: fix every BLOCK and FIX it raises (or say why you disagree in `log.md`), rerun pack-check, and put the
     verdict in the `done --result` line (for example "reviewer PASS, ATS 86"). A press that ends BLOCK is not finished. The
     reviewer never edits anything and never sends anything. Skip it only for a press that built no folder (a pass or a check).
   - **`ask`** is not a skill. It is the user talking to you through the board: answer it in the
     conversation exactly as if he had typed it. The args arrive as `Company :: question` when it
     came from a card, and as bare text from the top bar — use the company for context.
     **A card's ask is a per-job conversation.** Every card has a "Talk about this job" panel whose
     thread is that card's ask and Work-it commands in order, and your `done --result` text is what
     appears as the answer. So for an ask, write the real answer, not a receipt: use
     `done <id> --result-file <path>` for anything longer than a line (write the answer to a file in
     the scratchpad first), with `**bold**`, `code` and blank-line paragraphs. Answer honestly about
     what you have and have not verified, and never state a claim that is not in `facts.yaml`.
3. **`node scripts/actions.mjs done <id> --result "<one line the user can read on the board>"`**
   (or `--result-file <path>` for an answer), or `--failed` with the reason. The result line is the receipt and it renders on the card, so
   "dossier + tech-read written, resume 84, DM drafted in outreach.md" beats "done".

Report each command in the conversation too. **The board is a trigger, not a replacement for the
transcript** — a result line is one sentence and cannot carry the reasoning.

## Rules the board does not relax

Every ground rule in `CLAUDE.md` still applies to work that arrives this way, and three matter
more here because a button makes them easy to forget:

- **Nothing is ever sent or submitted.** A press means draft, research, tailor. It never means
  send an email, submit a form, or fire a DM. The C lane (`/autoapply`) is the only autonomous
  path and it is not reachable from a button.
- **Truth still lives in `profile/facts.yaml`.** A button does not authorise a claim that isn't
  traceable to it.
- **Pressing Work it already moved the lead (the user, 2026-11-07).** The new board (`web/`, :7778) records the lead as
  worked (`leads.md` [d]) and puts a `drafted` row in the tracker the moment he presses it, through
  `scripts/lib/transitions.mjs`. So the pipeline finishing a `work` press does not touch `leads.md` or the tracker status
  itself: it fills `applications/{slug}/` and the card in Drafts shows what is ready. **Passing, proceeding and marking
  sent stay his**, from the Drafts card. Never write `leads.md` or `tracker.md` from a work press except through
  `moveJob`. A `work` command from the new board arrives as `CMD <id> :: work <Company>` exactly like the old board's.

## Going offline

`node scripts/actions.mjs offline`, or just end the session — the watcher dies with it and the
board notices within 30s. `node scripts/actions.mjs status` says which state you are in.
