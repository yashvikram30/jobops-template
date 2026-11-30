# Cold methods: direct cold email and cold LinkedIn to startups (the user, 2026-10-21)

The cold segment is direct contact with a named person at a startup, by email or LinkedIn, with or without an
open job. It exists because most startups hire from people who show up with proof, and because a generic
AI-written message is the one thing every founder already ignores. **Read `profile/voice.md` and
`profile/outreach-playbook.md` first; this file adds what is specific to the segment.** Nothing here is sent
for him. Drafts only.

## Creative first (the user, 2026-10-21): the message is a made thing, not a written email
A generic AI-written email is the thing every founder already ignores. In this segment **the deliverable is a creative piece made for
that one person, and the email is only a wrapper (about 70 words) that carries its link.** A long text email is the fallback, never the
plan. Pick the format that fits the person:

| Format | Best for | Who makes it |
|---|---|---|
| **60 to 90 second screen recording** with a small face bubble: show the real thing on their product, then say the finding aloud | Product or CEO-type readers, anything visual | Session writes the script and shot list, the user records |
| **Hand-drawn sketch or handwritten note**, photographed: a state diagram, a before/after, three lines in his own handwriting | Engineers and founders; the only format that cannot be mistaken for a template | Session writes the exact lines and layout, the user draws and photographs |
| **Annotated one-pager (PDF and PNG)**: the evidence as a clean visual (terminal capture, chart, diagram) | Everyone; goes in the email and the LinkedIn message | Session builds it (`node scripts/onepager-pdf.mjs page.html`) |
| **Live mini-demo** at `example.com/{company}` or a tiny repo: a working thing against their public API or docs | Developer-tools companies | Session builds, the user publishes |
| **Short voice note** (30 to 45 seconds) | LinkedIn after a connection is accepted | the user records |
| **GIF** of a bug or flow on their product | Teardowns of an interaction | the user records, session writes the steps |
| **Posted handwritten letter** with a printed one-pager | A startup with a published office address and a high-value target, used rarely | the user |

**Brief standard.** For every target the session writes `applications/{slug}/creative-brief.md`: the format and why it suits this reader,
what the package contains, a timed script or exact handwritten lines, how to record or photograph it, where to host it (unlisted Loom,
YouTube or Drive), and what to re-check on the day (a number, a header, a page). The session **builds every part that is not the user's voice
or hand**: the one-pager, the diagram, the code, the script. It never says a recording or a drawing exists before he has made it, and the
wrapper carries a `[VIDEO LINK]` placeholder with "do not send before the video exists".

**What makes it creative and not generic.** It is made for this person, it shows a real observation (a number that does not reconcile, a
header, a retry path) rather than praise, it has the user's voice or hand in it, and it ends with a confident ask. If the same piece could be
sent to any other company with the name swapped, it fails.

## The rule under it: one real artifact the reader can check in under 60 seconds
Not a link to Example Project (that is the proof bank). An artifact is something that did not exist yesterday and is about *their* product:
a teardown, a bug report with a repro, a small PR, a recording, a diagram, a script against their API, two internals questions. If no
artifact can be made in about 45 minutes, **skip the target**. Do not write the generic version.

## The creative methods (pick the one that fits the company, never the same one twice in a row)
1. **Teardown.** Use the product for 20 minutes. Send one specific thing that broke, confused or could be faster,
   with the steps to repeat it and one idea to fix it. Needs a real session in their app.
2. **Tiny PR or issue.** If they have a public repo, fix a real small bug, typo in docs or failing test, or open
   a clear issue with a repro. `gh-tools/pr-wedge.mjs {org}` finds the openings. The PR is the message.
3. **Two internals questions.** From `/tech-read`: the stack probe and their docs or API spec, then two questions
   only a reader of their internals would ask (questions cannot be wrong the way a claim can).
4. **Screen recording, 60 seconds.** A short Loom of a flow in their product with one idea ("here is where a new
   user stalls, here is a fix"). The link is the artifact. No face needed.
5. **Mini-build.** A 50 to 150 line script, CLI or extension that uses their public API or docs and does one
   useful thing. Link the repo and say what it does in one line.
6. **Reply first, then message.** Leave a real technical reply under their post or changelog entry (never a
   compliment, a question or a correction with evidence). Message the person after, and refer to that reply.
7. **Changelog read.** Read their last 3 to 5 releases and say the pattern you see and one thing you would build
   next. Only if the changelog is real and recent.
8. **Public-data note.** One small chart or number from public data about their space or their own status page
   incident history, with the source. Never a number that is not checkable.
9. **First-month plan, one page.** A one-page, repo-specific plan for the first 30 days ("I would start with
   issue #N because ..."). Only when the repo is public and you read it.

## Finding the person (step 2 of the skill)
- Order of preference: the founder or CTO of a company under about 30 people; the engineering lead for 30 to
  200; a named engineer who wrote the relevant post or commit. A recruiter is the fallback, not the first choice.
- **Published addresses only** (their site, their post, their GitHub commit email, their docs). Never guess a
  pattern like first@company. If no address exists, LinkedIn is the channel.
- One person per company per run. A second person at the same company only after a reply or a 14-day silence.

## Channels and limits
- **Email** when an address is published. Subject names the artifact, not the job: `Found a bug in {feature}`
  or `{Product}: a 60-second note on {thing}`. 50 to 125 words, one ask, one link.
- **LinkedIn**, free account: a connection note is 300 characters at most. The note carries the artifact or the
  question, not a pitch. Message only after the invite is accepted (a non-connection cannot be messaged). State is
  tracked in `inbox/cold.md`. **He sends; the session never connects, messages, likes or follows.**
- Cadence: touch 1, then at most one follow-up after 7 days that adds something new (a second finding, a
  fix to the first one). Then stop. A follow-up that only asks "did you see my email" is not sent.
- Pace: at most 3 new targets per run and about 5 sends a day by hand, so each one is real.

## Register
- **Indian startups:** the India register in `profile/voice.md` (`Dear {Name}`, application or purpose stated in the
  first line, `Regards`). The artifact still leads; formal does not mean generic.
- **Everywhere else:** his usual plain voice, `Hi {Name}`, short.
- Always plain English, no em dash, no banned words, numbers only from `facts.yaml`, "built" never "maintain". **Sell yourself** (`profile/voice.md`): credentials in the first two sentences, a confident ask.

## The tests every draft must pass (reject and redo on any "no")
1. **Swap test:** replace the company name. Does the message still make sense? Then it is generic. Rewrite.
2. **Artifact test:** is there a link or attachment that exists only because of this person? If not, skip.
3. **60-second test:** can the reader verify the claim in a minute without replying?
4. **Model-tell scan:** delete "I came across", "I hope this finds you well", "I'm reaching out", "impressed by",
   "excited", "passionate", any compliment that is not a specific fact, any triple list of adjectives.
5. **Read-aloud test:** read it out. If a person would not say a sentence, change it.
6. **One ask,** small: a yes or no, a 10-minute call, or a pointer to the right person.
7. **Sell test:** do the first two sentences say why he is worth a conversation, with real credentials? Is there any apology, "no stress", "if an intern would be useful" or unprompted gap? Cut it. Constraints are availability, not apology.
8. **Honesty floor:** every claim traces to `facts.yaml`. Selling is emphasis and confidence, never an invented number or work he did not do.

## What goes where
- Per target, a folder `applications/{slug}/` with a short `dossier.md`, the artifact, and `outreach.md` holding
  the email (`## Title`, `**Subject:**`, body; the board shows it with Open in Gmail) and the LinkedIn note
  and one follow-up. Log the folder's tracker row as `drafted`, channel `cold email` or `cold LinkedIn`.
- `inbox/cold.md` is the segment's own list: one row per target with person, channel, method, artifact and state.
- Lessons (what got a reply) go to `profile/learnings.md` so the next run chooses better.
