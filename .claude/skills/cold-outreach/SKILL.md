---
name: cold-outreach
description: Cold email and cold LinkedIn to a named person at a startup, with a real, creative artifact in every message instead of generic AI text. Use for "cold mail startups", "cold DM founders", "work the cold segment", or when a startup is worth contacting before or without an open job.
---

# Cold outreach (the cold segment)

> **CLOSED by the user, 2026-12-04, until he asks to turn it on.** Check `profile/segments.yaml` first: if `cold: false`, do not run this skill, pick no targets and write no cold drafts, even if asked by a board button or a scout; tell him it is closed. Only his own words in chat reopen it (then set `cold: true`).

Direct cold email and cold LinkedIn to people at startups. The reader gets something real that the user made for
them, not a polished template. **Read `profile/cold-methods.md` first. It is the rulebook; this file is the
procedure.** Also read `profile/voice.md` (including the India register), `profile/outreach-playbook.md`,
`profile/facts.yaml` and `profile/learnings.md`.

**Sell yourself (the user, 2026-10-21):** every draft makes the case for hiring him in the first two sentences with credentials from `facts.yaml`, states a first-month deliverable, and closes with a confident, specific ask. No apologies, no volunteered gaps, no "no stress". Constraints are availability. Honesty floor unchanged: nothing outside `facts.yaml`. See `profile/voice.md`, "Sell yourself".

## Hard rules
- **Nothing is sent, connected, messaged, liked or followed.** Drafts only. the user sends by hand. LinkedIn and X
  are read-only here, in his own Chrome, never in parallel, never past the LinkedIn caps in `/jobsearch`.
- **Never guess an email address.** Published addresses only. If none exists, the channel is LinkedIn.
- **Creative first, never a generic email.** The deliverable is a made thing (video, handwritten or hand-drawn piece, annotated one-pager, mini-demo); the email is a wrapper.
- **No artifact, no message.** If a real artifact cannot be made in about 45 minutes, skip the target and say why.
- **Never describe an artifact that does not exist.** A teardown needs a real session in the product. A PR needs
  a real diff. Do not invent a bug.
- At most **3 new targets per run**. One person per company.
- Numbers only from `facts.yaml`. Example Project is "built", never "maintained". No Rust or Anchor.

## Procedure
1. **Pick targets.** Run `node scripts/cold-targets.mjs`. It ranks funding signals, YC grid hits and HN posts
   with no tracker row. Prefer: under 60 people, a named founder or engineer, India or a visa-sponsoring country or
   remote, and a product the user can actually use today. Drop anything where the user would have nothing honest to say.
2. **Find the person** (`profile/cold-methods.md`, "Finding the person"). Founder or CTO under ~30 people, an
   engineering lead for bigger teams, the engineer who wrote the relevant post. Read LinkedIn or X in the browser.
   Note the published email, if any, and the profile URL. If he already has a warm path (1st-degree connection,
   your college alum), use `/network-scout` instead and stop here.
3. **Research in 15 minutes.** `node scripts/stack-probe.mjs {domain} --slug {slug}`, their docs, changelog, status
   page, public repo. Use the product. Write a short `applications/{slug}/dossier.md`: what they do, the
   person, the one thing that stood out, the gap to say once.
4. **Choose the creative format** from the table in `profile/cold-methods.md` ("Creative first"): a recorded video, a hand-drawn
   or handwritten piece, an annotated one-pager, a live mini-demo, a voice note. Fit it to the reader (a CEO gets a short video, an
   engineer gets a terminal plus a hand-drawn diagram). Different from the last target's format. Then **build every part that is not
   the user's voice or hand**: the one-pager (`node scripts/onepager-pdf.mjs applications/{slug}/onepager.html`, PDF and PNG), the diagram,
   the code, the check script. Look at the rendered PNG before you call it done.
5. **Write `applications/{slug}/creative-brief.md`**: why this format suits this person, the package, a timed script (table of time,
   on screen, what he says) or the exact handwritten lines, how to record or photograph it, where to host it, and what to re-check the
   same day. Then **`outreach.md` holds only wrappers** (about 70 words each, `Creative first` banner, `[VIDEO LINK]` placeholder, "do not
   send before the video exists"): `## Cold email` with `**To:**` and `**Subject:**`, `## LinkedIn connection note` (300 characters at
   most), `## LinkedIn message after accept`, `## Follow-up (7 days, adds something new)`. A long text email is the fallback only.
   Name the recipient and address (or profile URL) in the intro. Never guess.
6. **Run the tests** in `cold-methods.md` (swap, artifact, 60-second, model-tell, read-aloud, one ask, honesty).
   Rewrite until all pass. Run `node scripts/pack-check.mjs {slug}` and fix errors.
7. **Record.** Add a row to `inbox/cold.md` (state `drafted`) and a tracker row in `applications/tracker.md`: status
   `drafted`, follow-up `none`, channel `cold email` or `cold LinkedIn`, note "Drafted, NOT sent". Run
   `node scripts/consistency.mjs --quiet` and `node scripts/dashboard.mjs`.
8. **Report** per target: who, the format, what the session built, **what the user must record or draw and the script**, where the email and LinkedIn note
   are on the board, and that they are his to review and send. Say which targets were skipped and why.

## The shape of `creative-brief.md` (the board draws it, so keep to it)
The board reads this file and shows a **Creative suggestion** panel on the target's card: format badge, why it fits, the package with
"built" and "yours" markers, a preview of `onepager.png`, the script table and the handwritten lines. Write it in this shape:
```
# {Company}: creative brief for {Person}
**Format:** one short line (e.g. 60-second screen recording with a face bubble, plus a one-page visual)
**Why a video and not an email:** one sentence on why this format suits this reader.
**The package (all made by the user for him):**
1. A 60-second screen recording ... (script below)
2. `onepager.pdf` ... (name each built file in backticks: it shows "built" once the file exists)
## Video script (60 seconds)
| Time | On screen | You say |
|---|---|---|
| 0:00 to 0:06 | ... | "..." |
**Recording:** one line on how to record and where to host it.
## Handwritten version (if you prefer paper)
> the exact handwritten lines, one `>` per line
## Before you send
- what to re-check the same day
```
`node scripts/pack-check.mjs {slug}` warns when the Format line or the script and handwritten parts are missing. Ticking the card's
three steps (make it, paste the link, send) records the application as sent with a 7-day follow-up, like any other card.

## After he sends
He tells the session (or ticks the card). Then the row becomes `sent` with follow-up +7d. If a LinkedIn invite is
sent and not accepted, the state is `awaiting-connection` (no message is possible). A reply is pipeline work:
draft the answer per CLAUDE.md. Record what got a reply in `profile/learnings.md`.

## Related
`/outreach` (the application-email skill for a lead with a posting) · `/network-scout` (warm and alumni paths) ·
`/tech-read` (the two internals questions) · `profile/cold-methods.md`
