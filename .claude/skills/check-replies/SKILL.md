---
name: check-replies
description: Sweep the user's Gmail for responses from companies in the application tracker — replies, rejections, interview invites — update tracker.md to match, and draft the response when one is owed. Run at session start (after followups.mjs) or whenever asked to check for replies.
---

# Check replies

The other half of the follow-up loop: `followups.mjs` watches the calendar, this skill watches
the inbox. Read-only on mail except creating reply drafts. **Never send, never delete, never
archive/label/mark-read anything.**

## Procedure
1. Read `applications/tracker.md`. Active rows = status `sent`, `followed-up`, `replied`,
   `screening`, `interview`. Skip `hold`, `rejected`, `ghosted`, `offer` (unless asked).
2. For each active company, search Gmail with `mcp__claude_ai_Gmail__search_threads` (load the
   Gmail tools via ToolSearch first, in one call: search_threads, get_thread, create_draft).
   Query by the contact address from the tracker/outreach.md when known
   (`from:hello@acme.example`), else by company name and domain (`from:@goodstack.example OR
   "Good Stack"`), scoped `after:` the row's applied date. Also check ATS senders — Ashby,
   Greenhouse, Lever, Workable, join.com send from their own domains with the company name in
   subject/body.
3. **Propose, then apply, citing the source (idea from `/gmail-sync` in MadsLorentzen/ai-job-search).** Build the whole
   batch of tracker changes first, each with the sender, date and the operative line of the email that justifies it, show it
   in the turn summary, then write it. A change with no email behind it is not made. Classify each hit and act:
   - **Real reply from a human** → status `replied` (date). Surface what they said, then
     draft the response per /outreach "Reply drafts" (voice.md binding, no em dashes): save to
     `applications/{company}/outreach.md` under `## Reply — {date}` AND create it as a Gmail
     draft on that thread. Set next follow-up `-` (ball's in the user's court now).
   - **Interview / call invite** → status `screening` or `interview`, note the proposed time.
     If it's a scheduling link, say so; don't book anything.
   - **Rejection** (human or ATS-generated) → status `rejected` (date), follow-up `none`,
     log the stage it died at per /outcome. No reply draft unless the user wants one.
   - **Auto-ack only** ("we received your application") → note it in the row's notes if
     useful; status unchanged.
4. Nothing found for a row → say nothing per-company; the calendar side handles silence.
5. End of turn, one summary: which companies moved, what changed in the tracker, which drafts
   are waiting in Gmail for his review. If nothing moved: "inbox quiet, tracker unchanged."

## Guardrails
- **Always open Spam too (the user, 2026-12-07).** In every sweep, on every inbox, also search `in:spam` (last 14 days) and read what is there: company and recruiter replies land in Spam. The Gmail MCP drops spam from results, so do this in his Chrome (`/mail/u/2/#spam`, `/u/3/#spam`). Read-only: never mark not-spam, move or delete; report each hit to the user.
- **Two inboxes (the user, 2026-10-23): check BOTH.** Company replies go to the address on the resume, `you@example.com` (Gmail account index `/mail/u/2/` in his Chrome; `/u/3/` is `you@gmail.com`, the address he sends from (moved from `/u/0/` on 2026-11-09; `/u/0/` is now his college mail and `/u/1/` is `you+other@gmail.com`, neither a job inbox)). Before 2026-10-23 only the send inbox was swept, so two rejections and a next-stage update sat unseen for days. Sweep `/u/2/` first, then `/u/3/`. Gmail search from a script tab can show a stale list: confirm the hash and row count changed before trusting it.
- Tracker edits follow /outcome conventions (status vocabulary, dates, mark-processed is NOT
  re-run here — it already ran at folder-complete).
- Don't paraphrase a rejection into softer words; quote the operative line.
- A newsletter/marketing mail from a tracked company is not a reply. Ignore it.
- **If the Gmail MCP is unavailable, open mail.google.com in the user's logged-in Chrome and run the same searches there (his rule, 2026-10-19).** Read-only: never send, delete, archive, label or mark read, never type credentials. If even that is blocked, report it plainly and move on; never
  guess at inbox state.

## Write what needs his hand onto the board

Gmail is reachable only from a session (the MCP), so there is no cron that can watch the inbox.
This skill *is* the watcher, and it runs at session start. Its job does not end at a tracker edit:
**anything a reply leaves owing to the user becomes a card in `inbox/actions.json`**, then
`node scripts/actions.mjs`. Card rules are in `.claude/skills/autoapply/SKILL.md` § 5.

- A reply needing an answer → a card whose steps are `["Read the draft", "Send it"]`, with a
  button straight to the Gmail draft
  (`{"label":"Open the Gmail draft","action":"open","target":"https://mail.google.com/mail/u/3/#search/in%3Adrafts+{company}"}`)
  and the thread. `onDone.tracker` sets the status the reply moved it to.
- An interview or call invite → `kind: "action"`, grade the company carries, steps for the real
  actions (confirm a time, prep). Put the proposed times in `sub`, not in the background.
- A rejection → no card. The tracker row is the record and there is nothing for him to do.
- A request for a document, a form, an ID, a signature → a card, because those are exactly the
  items that get lost in a thread. One step per artifact they asked for.

**A reply card is the highest-priority thing on the board.** It is a human who answered, which is
the scarcest event in this pipeline: 178+ leads to produce the first one. Put it in the `action`
section (which renders first) and say in the turn summary that it is there.

## Run log

At the end of every run, record it for the board's Report tab: `node scripts/log-run.mjs "Gmail" ok|partial|failed --note "why, if not ok"`.
