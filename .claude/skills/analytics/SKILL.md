---
name: analytics
description: Open the JobOps analytics page (funnel, sends per day, what converts by channel, framing and grade, lead pile, drafts waiting, overdue follow-ups, scout health, referrals, cold segment) and say in plain words what the numbers show. Use for "/analytics", "show me the analytics", "how is the job search going", "what is converting".
---

# Analytics

The page lives on the board at **http://localhost:7777/analytics** (data at `/api/analytics`), rebuilt from the files on
every load. It is also written to `analytics.html` by `node scripts/analytics.mjs` (add `--open` to open it, `--json`
to print the data). All numbers come from `scripts/lib/state.mjs` (tracker, leads, folders) plus `inbox/run-log.jsonl`,
`inbox/.query-log.json`, `inbox/referrals.md` and `inbox/cold.md`. Nothing is sent anywhere.

## Steps
1. Make sure the board is up: `curl -s -o /dev/null -w "%{http_code}" http://localhost:7777/analytics`. If it is not 200, start it
   with `node scripts/actions.mjs --no-open` in the background (a board started before `analytics.mjs` existed must be restarted).
2. Open it: `open http://localhost:7777/analytics` (or `node scripts/analytics.mjs --open` for the static copy).
3. Read `node scripts/analytics.mjs --json` and tell the user, in a few plain sentences: applications sent and how many heard back,
   the median wait for an answer, pace against last week, the oldest drafts waiting, overdue follow-ups, and the one thing the
   data does or does not support (channel, framing, grade).
4. **Be honest about sample size.** A rate from fewer than 10 sends is a hint, not a result, and the page hatches it. Do not
   recommend a strategy change from a group of three. Say that a "heard back" includes a clear no and excludes silence, and that
   tracker send dates are often the day a board card was ticked.

## Rules
- Read-only. This skill never edits the tracker, leads or any draft.
- The page's classifiers (`channelOf`, `framingOf`, `sourceOf` in `scripts/analytics.mjs`) bucket free text. If a bucket looks wrong,
  fix the classifier there, not the tracker.
