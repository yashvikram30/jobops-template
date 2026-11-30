# Outreach playbook: rules, formats and templates for cold email and cold messages

The one place to look before writing any message the user will send to a person he does not know, or
barely knows. `/outreach`, `/network-scout`, `/x-scout`, `/autoapply` and `/cover-letter` read this
before drafting. Why each rule exists, and how sure we are: `profile/outreach-research.md`.

Binding companions: `profile/voice.md` (how he sounds, banned words, no em dashes) and
`profile/facts.yaml` (the only source of claims). Where this file and `facts.yaml` disagree,
`facts.yaml` wins.

---

## 1. The ten rules

1. **Truth first.** Every claim, number and project in a message traces to `facts.yaml` or
   `stories.md`. If it cannot, cut it. No percentages, user counts or prize amounts he cannot defend.
   No Rust or Anchor anywhere. Never say Example Project has users.
2. **One reader, one message.** It must be impossible to send to anyone else. Name the person and one
   real thing about their product, post or team. If the research cannot fill that slot, do not send.
3. **Specificity beats length.** Say the exact stack and the exact thing built with it, in their
   vocabulary, in one line. A founder should decide "has built our kind of thing" in five seconds.
4. **Proof, not praise.** No "I love what you are doing", no "passionate", no "thrilled". Replace every
   adjective with a name, a link or a fact.
5. **Be a person.** One plain, true line about what he is doing right now (a backend intern in your current city,
   a repo he maintains). Not an invented quirk, not a hook.
6. **Smallest honest ask.** One ask the reader can finish in under two minutes: "is the seat still
   open", "could you flag my application", "can I send code". Never "any opportunity". Never a
   call as the first ask unless nothing is posted.
7. **Say the seat honestly.** 2027 new grad, internship from January 2027, intern in your current city until
   25 Dec 2026, moving back to India in the first week of January 2027. Never write as if he has years
   of experience.
8. **Warm before cold.** A shared school, a mutual, a repo they maintain or a post of theirs comes
   first. Alumni get an invite and then an ask, never an ask in the invite.
9. **Short, in his voice.** 50 to 125 words for email, 300 characters for an invite, 40 to 120 words
   for a reply. Greet by name. No em dashes (the top "an AI wrote this" tell), no banned words, no
   "I hope this finds you well".
10. **Never send for him.** Drafts only, into `outreach.md`, `inbox/referrals.md`, `inbox/replies.md`
    or a Gmail draft. Never accept a request to run code, clone a repo or move to Telegram.

## 1b. Standing standard for letters and cold emails (the user, 2026-10-14, applies by default)

Set after a web check of cover-letter guidance (short, role-specific, one concrete example, a named
reader where possible) and an audit of the first twelve letters, ten of which read as one template.
Every cover letter, "why us" answer, cold email and referral ask follows this unless he says otherwise.

1. **Never open with "I am applying for X" or anything about himself.** Open with their world: one
   real, specific observation from the dossier, tech-read or the posting itself (a product page, a
   docs line, a post). If the research cannot fill that slot, say so and ask; do not write filler.
2. **Name the reader when one is published** (hiring manager, founder, the engineer, the team). A team
   name is better than "Hiring Team"; a generic greeting is the fallback, never the first choice.
3. **One proof, not three.** The single project closest to their problem, with a checkable artifact
   (repo link, merged PR, contributor count) and only numbers in `facts.yaml`. Do not repeat the same
   Example Project sentence across companies: re-angle the same true work to what this company's problem is.
4. **One first-month move.** One or two sentences: "I would start with X, because Y", taken from the
   dossier's week-one section. Plausible and small, never grand. Cold emails may fold it into the ask.
5. **Mirror exactly one company phrase**, from their own docs or posting, used naturally.
6. **Do not volunteer gaps (the user, 2026-10-21).** Constraints (the January 2027 start, mid-2027 availability, India hours) are stated as
   availability. A skill he lacks is mentioned only when the posting makes it a hard requirement or a form asks, in one short sentence that
   says what he has instead. Never lead with, or end on, what he lacks. See `profile/voice.md`, "Sell yourself".
7. **Close with a confident, specific ask** (a call this week, a 15-minute walkthrough, who runs hiring) or a link, not enthusiasm and not "no stress". Under 200 words for a letter, 50 to 125 for a
   cold email. Plain English (`voice.md`), no em dashes.
8. **Same-template check before saving:** put the new letter next to the last two. If the paragraph
   shapes or the proof sentence match, rewrite. Reference: `applications/mistral/cover-letter.md` and
   `applications/electronic-arts/cover-letter.md`.

---

## 1e. Sell yourself (the user, 2026-10-21)
Applies to every message he sends. The first two sentences state why he is worth a conversation, with credentials from `facts.yaml`
(see the credentials line below). Then the first-month deliverable, then a confident ask. Do not open with questions, apologies or
gaps. Full rule and the banned softeners: `profile/voice.md`, "Sell yourself".
**No logistics questions in a cold message (the user, 2026-11-06):** never ask the start date, internship length, stipend or pay. Sound eager and confident, propose him as valuable (credentials, a first-month deliverable), and end on a strong ask he controls, such as a trial task, a prototype this week, or sending his resume.

**Credentials line (pick the version that fits, never invent beyond `facts.yaml`):**
- Backend or data: "I lead the Processing Options team at your employer in your current city on a Django and Celery platform, where I redesigned the refresh flow and built the LLM semantic checker."
- GenAI: "I built Example Project, which fetches real law text before the model answers. It placed second runner-up at a hackathon and has 15 contributors. I also published example-sdk, an npm SDK for shared agent memory."
- Open source: "I have merged PRs in an open-source project, sugarlabs and rad-ui, and built Example Project with 15 contributors."
- India register adds: "final-year B.Tech Computer Science at your college, CGPA 0.00".

## 1d. The cold segment
Direct cold email and cold LinkedIn to startups with a real artifact in every message has its own rulebook:
`profile/cold-methods.md` (methods, tests, limits) and the `/cold-outreach` skill. Everything here still applies.

## 1c. India register (the user, 2026-10-21)
Emails to Indian companies and roles use the formal structure in `profile/voice.md` ("India register"): subject
`Application for {Role}: Your Name (your college, 2027 batch)`, `Dear {Name},`, a first line that states the
application, the college and CGPA line, one proof, the availability line, a polite `Could you please let me know`, a
thank-you, then `Regards,`. This overrides rule 1b.1 (no "I am applying for") and the "Hi {Name}" templates in
section 3 for those emails. Plain English and every other rule still apply.

### A2 worked example for an Indian company (the user, 2026-11-26; use this exact shape by default for every posted seat)
{Company}, Full Stack Intern, Hyderabad. This is A2 inside the India register of section 1c: formal greeting and application stated in the first line, the college and CGPA line, exactly three hyphen bullets with a link each, one availability line with the portfolio, one small polite question, a thank-you, `Regards,`. 125 words or fewer when the facts allow. Any skill, agent or session writing an email for a posted seat reads this section first and copies this shape; do not write prose paragraphs of proof or an ask that is not a question.

> Dear {Company} Team,
>
> I am writing to apply for the Full Stack Intern role in Hyderabad that you posted on X. I am a final-year B.Tech student at your college (CGPA 0.00), and I build the React, Express and Next.js apps your post describes.
>
> - Nexus, a React and Express app where an AI agent answers from saved links, with BM25 search and citations (https://nexus-seven-mu-86.vercel.app)
> - Rebase, a Next.js app with an in-browser code editor and 35 debug exercises (https://rebasecs.vercel.app)
> - Animated statistics cards merged into the Sugar Labs site (https://github.com/an open-source project/pull/685)
>
> I can work from your Hyderabad office from about 10 January 2027 (intern in your current city until then). My portfolio is example.com and my resume is attached. Could you please let me know if the seat is still open?
>
> Thank you for your time and consideration.
>
> Regards,
> Your Name

For a non-Indian company the same shape applies with `Hi {Name},` and the first line about them (no "I am writing to apply"). The subject follows the posting if it dictates one, else section 4.

---

### A2-lite: the same email, as a DM (the user, 2026-11-26; default for every LinkedIn or X message that is not an invite)
The A2 email cut down to chat. Four bubbles, each its own line, one idea each, in his texting voice (`profile/voice.md` "LinkedIn DMs"):
1. `Hello {Name}, I'm the user, a final-year CSE student at your college` (add "your junior" only for an your college alumnus).
2. The first line about them: `Saw {Company} is hiring a {role as posted}` plus what he did (`I applied: {job URL}` only after he has, or `I emailed my resume to {address}`).
3. One proof, one link (the project that matches their seat, never the internship).
4. One small question he controls: `Could you refer me for it?` or `Could you tell me who reads that inbox?`.
No signature, no thank-you paragraph, no list of skills, no em dash. The invite note (C1, 300 characters) is only bubbles 1 and 2 plus the proof and asks nothing; stage 2 and cold DMs use the four bubbles above. Going forward only; do not redraft sent messages.

---

## 2. Pick the channel and the template

| Situation | Channel | Template | Length |
|---|---|---|---|
| Seat is posted, founder or CTO reachable | Email | **A2** (default, 2026-11-25), or A when no real idea or three shipped items fit | 70 to 125 words |
| Nothing posted, founder or CTO reachable | Email | A. Founder or hiring manager | 50 to 125 words |
| Seat is posted, only a recruiter or form | Email or form note | B. Recruiter | 50 to 100 words |
| An alumnus or employee exists at the company | LinkedIn invite, then ask | C1 invite, C2 ask | 300 chars, then 80 to 140 words |
| Nothing posted, a team engineer is reachable | Email or X DM | D. Technical question | 40 to 90 words |
| A founder posted a hiring thread or tweet | Reply in thread, then DM | E. Reply to a hiring post | 30 to 80 words |
| No response | Same channel | F. Follow-up | 25 to 60 words |
| They replied | Same thread | G. Reply | 40 to 120 words |
| After a referral or a call | Same thread | H. Thank you and close the loop | 20 to 50 words |

A-grade lead: founder email plus the form the same day plus one engineer-level ask.
B-grade: form plus one hiring-manager email. C-grade: not worked here, the `/autoapply` lane writes its
own short email.

---

## 3. Templates

`{braces}` are the slots. Fill each with something true and specific, then rewrite in his voice.

### A. Founder or hiring manager email

Subject: `{the specific thing from their product}, from a 2027 grad` (or `{Role}, {one-line qualification}`)

> Hi {Name},
>
> {One real observation: what they shipped, a decision in their changelog, a post of theirs, and the
> specific thing you noticed.}
>
> I'm a 2027 your college grad and a backend intern at your employer in your current city. {The stack line: the exact
> stack and one thing built with it.} I also built {Example Project / example-sdk / the project that
> matches them}, {one checkable fact} ({link}).
>
> You have {the posted seat}. Is it still open? I can send my resume today, or code first if that is
> more useful.
>
> the user
> example.com

**Example (backend and data infra, a scraping company):**

> Subject: Your per-engine block classification, from a 2027 grad
>
> Hi Priya,
>
> Your post on telling a Cloudflare challenge from an empty result is the part most scrapers get
> wrong, and I wrote my own classifier for it.
>
> I'm a 2027 your college grad and a backend intern at your employer in your current city, working in Django,
> Celery and Redis on a change-monitoring platform where I redesigned the refresh flow. My own repo,
> example-scraper, runs DuckDuckGo and Brave behind one engine protocol with per-proxy pacing
> and quarantine (github.com/your-handle/example-scraper).
>
> You have a backend seat open. Is it still available? I can send my resume today, or code first.
>
> the user
> example.com

(Check against `facts.yaml` before using that repo line: no success rates or speeds, and keep the
internship's internals out of it.)

### A2. Posted-seat email: the "first line about them" format (the user, 2026-11-25)

Source: a public X post by @punyakrit_22 (2026-11-24, image "same me, different first line"). His July emails opened
with himself ("TL;DR: full stack engineer...") and got 15 replies from 145 sent. His September emails opened with
the company's own seat ("Saw {company} is hiring a {role}...") and got 14 replies from 35. One person's own count,
not our data, so treat it as a strong hint and **measure it here** with `/analytics` (tag each send `A` or `A2` in the
section 8 log). Use A2 whenever there is a posted seat and a named person; use A when nothing is posted.

The shape, in this order:

1. **First line is about them.** Their seat, named exactly as posted, and what they build. Never "I am a ...".
2. **Three things shipped, not a skills list.** Three short hyphen lines, each a real thing he built, the one
   fact that makes it checkable, and a link. A number only when it is in `facts.yaml` (24 API route files,
   8 Mongoose models, 15 contributors, 53 commits for Example Project, a merged PR by its number). No number
   in `facts.yaml` for that item: the link is the proof, never invent one (rule 1).
3. **One idea for their product** (the first-month move from the dossier), if the research gives a real one.
   No real idea means no line; never filler.
4. **Availability, honestly, in one short line** with the portfolio: "Free to start from January 2027
   (intern in your current city until 25 Dec). example.com". Never "ready to start now" (he is not, rule 7).
5. **End on one small question he controls**, answerable in a line: "Is the seat still open?" or "Can I send
   code first?". A quick call is allowed here only as a second option, never the first ask (rule 6).

> Hi {Name},
>
> Saw {Company} is hiring a {role as posted}. I build {the matching thing} and would like to work on
> {their specific product or problem}.
>
> - {shipped thing 1}, {checkable fact} ({link})
> - {shipped thing 2}, {checkable fact} ({link})
> - {shipped thing 3}, {checkable fact} ({link})
>
> {One idea for their product, one sentence.}
>
> Free to start from January 2027 (intern in your current city until 25 Dec). example.com
> {One small question?}
>
> the user

Checks on top of section 7: the first sentence names them and not him; exactly three bullets, each with a
link; no skills list; no em dash (hyphen bullets only); no "ready to start now"; 70 to 125 words. India
companies keep the formal register of section 1c (`Dear {Name},`, application stated first, `Regards,`) and
the three bullets still apply.

### B. Recruiter email

Subject: `{Role}, 2027 grad, {the one qualification that matches the JD}`

> Hi {Name},
>
> I'm applying for {Role} ({job link or ID}). I'm in the 2027 batch at your college and a backend
> intern at your employer in your current city, working in {the JD's stack, only what is true}.
>
> {One proof line that matches a JD requirement, with a link.}
>
> My resume is attached. Is there anything the team needs that is not in it?
>
> the user
> example.com

### C1. LinkedIn invite note (300 characters, asks for nothing)

> Hello {Name}, I am the user, CSE '27 at your college, so your junior. {One true line about their work, or the
> role he is applying for.} Would be good to connect with a senior from campus.

(Junior line only for an your college alumnus. For anyone else: "I am the user, a final-year student at your college
your city" and the role. No internship detail: they do not know the project. the user, 2026-10-29.)

### C2. Referral ask, after they accept (send the next day, not the same hour)

> Hello {Name},
>
> I am the user, a CSE '27 student at your college, so I am your junior. I have applied for {Role}: {job URL}
>
> I build backend in {stack}, and my open-source app {project} is here: {repo link}. Could you please
> refer me, or tell me who runs hiring for that team? I can send my resume.
>
> Regards,
> the user

The job URL is required. If he has not applied yet, say "I am applying for" and send the ask after he
submits. No internship detail and no "lead the team" lines (the user, 2026-10-29, see `profile/voice.md`).

### D. Technical question (nothing posted)

> Hi {Name}, I read {the specific post, repo or changelog entry}. {One precise question about a choice
> they made, which shows he read it.} I ran into the same trade-off in {project} and went {one
> sentence}. Curious whether {their reason}.
> the user, 2027 grad, example.com

A reply to the question is the win. Do not ask for a job in this message.

### E. Reply to a hiring post (HN, X, LinkedIn)

> {Name}, {the role they posted} is close to what I do: {stack line}. {One checkable artifact and
> link.} 2027 grad, in your current city until December and in India from January. Resume or code, whichever you
> prefer.

### F. Follow-up (one, 4 to 5 business days later, adds something new)

> Hi {Name}, following up once on {Role}. Since I wrote, {one new true thing: a merged PR, a fix to
> something of theirs, an answer to their changelog, a shipped feature}. Still glad to send the
> resume or code. If the seat has closed, no worries.

Second and last follow-up: 5 to 7 days after the first, a single line, same thread. Then stop.

### G. Reply to a reply

> Hi {Name}, thanks for getting back to me. {Answer their question directly in one or two
> sentences.} {The one thing they asked for, attached or linked.} {A concrete next step: a time, or
> "I'll send X by Thursday".}

### H. Thank you and close the loop

> {Name}, thank you for the referral to {team}. I've submitted ({date}). I'll let you know how it goes
> either way.

---

## 4. Subject lines

| Use | Pattern |
|---|---|
| Founder, product-specific | `{Specific thing they built or decided}, from a 2027 grad` |
| Recruiter or HM | `{Role}, 2027 grad, {matching qualification}` |
| Alumni (true only) | `your college '27 to {Company}, a quick one` |
| Referred (true only) | `{Mutual} suggested I write about {Role}` |
| Follow-up | `Re: {original subject}` |

Avoid: "Application for", "Job application", "Seeking opportunity", "URGENT", any subject in capitals,
and anything that could be sent to ten companies unchanged.

---

## 5. Proof bank (pick the one that matches THEIR problem)

All of these are in `facts.yaml`. Pick by the company, not by his ranking.

| They work on | Lead with |
|---|---|
| Scraping, data pipelines, monitoring | The your employer refresh redesign (Django, Celery, Redis: Beat fires requests and the refresh endpoint does the pulling), and example-scraper |
| Backend or full-stack product | Example Project: RAG-style chat grounded in statute text, 24 API route files, 8 Mongoose models, 15 contributors, 53 commits, built by the user and entered into a hackathon (not maintained) |
| LLM apps, agents, RAG | Example Project's grounding pipeline, Nexus (BM25 passage ranking with citations), example-sdk (a published npm SDK for shared multi-agent memory) |
| Web3, Sui, EVM | Legacy (Solidity, Foundry, an identity check, a hackathon), Example Web3 Project (Sui, Seal, Walrus), example-sdk |
| Open source or dev tools | A merged PR by number, Example Project contributor count, example-sdk on npm |
| Hackathon-minded teams | a hackathon second runner-up (Example Project), a hackathon honourable mention. Two placements only. Never imply more |

Never use: any percentage, a user count, prize amounts, "won a major hackathon", the internship's
internals beyond what `facts.yaml` allows, or any Rust or Anchor project.

---

## 6. Cadence and timing

| Step | When |
|---|---|
| Invite, then ask | Ask the next day after they accept, not the same hour |
| First email | Tuesday to Thursday, 8 to 10 in the recipient's time zone (IST for India, so early afternoon in your current city) |
| Follow-up 1 | 4 to 5 business days later, with something new |
| Follow-up 2 | 5 to 7 days after that, one line |
| Stop | After the third touch. Record `no-reply` and move on |
| Same person, new seat | Not for 60 days |

Two touches is the system's standing limit for sent applications; cold outreach may use three.

---

## 7. Pre-send checklist (all must be yes)

- [ ] Greets by name, and the name is spelled right
- [ ] One thing in it could not have been sent to anyone else
- [ ] The stack line names only things he has actually used
- [ ] Every number is in `facts.yaml`; no percentages
- [ ] One link, and it works
- [ ] One ask, completable in two minutes
- [ ] The seat is stated honestly (2027 grad, January 2027, your current city until 25 Dec)
- [ ] No em dash, no banned word, no "I hope this finds you well", no "passionate"
- [ ] 50 to 125 words (email), 300 characters (invite)
- [ ] Not already sent to this person or company (`inbox/referrals.md`, tracker, Gmail)
- [ ] Recruiter or DM asking him to run code or move to Telegram? Stop and flag it

---

## 8. Log every send

The tracker has no template or channel breakdown yet, so we cannot say what converts. For each send,
append one line to `inbox/outreach-log.md`:

```
{date} | {company} | {person, role} | {channel} | {template A, A2, B-H} | {words} | {weekday hour} | {artifact linked y/n} | reply: {y/n} | days: {n} | outcome: {text}
```

Review at 30 sends: reply rate per template and per recipient role, then drop what does not beat the
baseline. Until then every rate in `outreach-research.md` is a prior, not a result.

---

## 9. What not to copy from the Soham Parekh emails

- No name in the greeting.
- A wall of 18 keywords only works because every one was something he claimed to have used. Ours must
  be true and short enough to read in one breath.
- The overemployment. The outreach got him interviews; the lack of real work ended it.
- Anything that implies years of experience he does not have.
