# Cold email and cold messaging: research memo (2026-10-14)

Asked for by the user: look at the Soham Parekh cold emails and improve our cold email and cold messaging.
**Read the confidence notes first.** Most of what circulates about this is blog and vendor marketing, and
the one primary source (the email itself) could not be read in full.

## What was and was not verifiable

| Item | Status |
|---|---|
| The full text of any Soham Parekh email | **Not retrieved.** The Scribd copy and the X thread are behind a login or a 402. Fragments below come from a Substack breakdown (Relocate Me, 2025-08-05) that reproduced one email (Moondream) and quoted another (Happenstance), and from a GitHub skill that deconstructs it. |
| That the emails were short, specific and sent to hiring startups | Reported consistently by the Substack breakdown. |
| That he held several jobs at once and was exposed for it (July 2025) | Widely reported. Copy the form of his outreach, never the conduct. His case is also a lesson in why **claims must be true**: the outreach got him through the door, and the lack of real work ended it. |
| Reply-rate numbers from template sites (JobRise "18 to 25% for referral requests", Let's Code "3 to 5x") | Vendor claims with no method. Treat as priors, not facts. |
| Length data | Boomerang (2016, vendor, 40M emails): replies hold above 50% between 50 and 125 words. UMass and {Company} Research (SIGIR 2017, peer reviewed, general email): reply rate peaks near 40 words (9.6%) and falls to 2.8% by 500. Both say short wins; neither is cold job outreach. |
| Job-seeker cold email conversion data | **None found.** Our own tracker is the only real data we will get (see the last section). |

## What the Soham pattern actually is (from the Moondream and Happenstance emails)

1. **No greeting by name, about 180 to 240 words.** Not short by our standard. It works because every
   sentence is dense, not because it is brief.
2. **A specificity wall.** The Moondream email names four prior companies, eight distinct stacks and six
   systems or workflow nouns, about 18 keywords in one message. A founder can pattern-match "has built
   the thing we are hiring for" in five seconds.
3. **One human line, self-deprecating and a little odd.** Quoted from the Happenstance email: "I don't have
   many hobbies outside coding. I am not athletic, bad at singing, don't drink, can't dance. Building is
   the only thing I am good at." It mirrors the identity founders say they want (obsessive builder) and
   makes the email unmistakably from a person.
4. **A "why you" line tied to their mission**, not praise: inspired by what they are doing, and 0 to 1 or 1
   to 100 as the thing he wants to chase.
5. **A tiny ask.** "Would love to hear from you soon." No call, no meeting, no referral.
6. **Chosen targets**: companies actively hiring (subject lines like "Engineers Opportunity at Skynet"),
   founders and CTOs of small teams, often a shared background.
7. **A one-page resume behind it** that was results-first.

What this says for us: specificity density and target selection did the work. Subject-line cleverness,
flattery and length were not the lever.

## How our current templates compare

| Aspect | Ours today (`.claude/skills/outreach/SKILL.md`) | Gap |
|---|---|---|
| Length | 50 to 125 words | Fine. The research supports short; do not pad to Soham's 180. |
| Opener | "saw you just shipped X, I built something similar and hit Y" | Strong when X and Y are real. Weak when the dossier is thin and it degrades to praise. |
| Specificity wall | One proof point | **Missing**: no line that lists the exact stack in their vocabulary. This is the cheapest lift. |
| Human line | Banned fluff, good, but nothing replaces it | We lose the "this is a person" signal. One honest line about what he is doing right now (a backend intern in your current city, a repo he maintains) does it. |
| Ask | "Would 15 minutes be useful" | A call is a bigger ask than a one-line reply. For internships the smaller ask is "is the seat still open? I will send the resume today". |
| Referral ask | Invite, then a stage-2 ask | Good structure. It lacks a **paste-ready blurb** and the job link or ID in the first line, and it was written before he applied. |
| Targeting | By grade | Not by "actively hiring and under about 200 people", which both guides name as the main selector. |
| Measurement | None per template | We cannot tell which template converts. |

## Rules to adopt (each one is traceable above)

1. **One specificity line** in every cold email: the exact stack and one thing built with it, in their
   vocabulary, all of it true and in `facts.yaml`. No claim he cannot defend. No Rust or Anchor.
2. **Open with something about them**, never "I love what you are doing". If the dossier cannot fill the
   slot with a real observation, do not send.
3. **One human line** that a model would not write: a true, specific, slightly plain fact about what he is
   doing now. Not a quirk invented for effect.
4. **Smallest honest ask.** Internship or new-grad seat that is posted: "is it still open, and can I send
   the resume today". Not posted: a technical question. Referral: a request the employee can complete in
   two minutes.
5. **Referral message carries**: the job link or ID in line one, whether he has applied (and where), a two
   or three line blurb the person can paste into the referral form, and a plain way out.
6. **Greet by name.** The no-name greeting in the Soham emails is a flaw, not a technique.
7. **Cadence**: send Tuesday to Thursday, morning in the recipient's time zone; one follow-up after 4 to 5
   business days that adds something new (a commit, a shipped fix, an answer to their changelog), a second
   5 to 7 days later, then stop. Three touches in total.
8. **Target** founders and CTOs of teams under about 200 who have a posted role, alumni, and people who
   share a school or city. Do not cold email a large company's recruiter inbox when an alumnus exists.
9. **Short beats clever at the connection-request stage.** The 300-character invite note names the school
   and the shared context and asks for nothing.

## Proposed templates (all em-dash free, all claims from facts.yaml)

**Founder or hiring-manager email.** Subject: `{specific thing from their product}, from a 2027 grad`
> Hi {Name},
>
> {One specific observation about their product or a recent change, with what you noticed about it}.
>
> I am a 2027 your college grad doing backend work at your employer in your current city right now: Django, Celery,
> Redis and React/TypeScript on a monitoring platform, where I redesigned the card refresh flow. I also
> maintain Example Project, an open-source legal-tech repo with 15 contributors ({link}).
>
> You have {the posted seat}. Is it still open? I can send my resume today, or code first if that is more
> useful.
>
> the user
> example.com

**Referral ask, stage 2 (after they accept).**
> Hey {Name}, thanks for connecting. Quick one, and a no is completely fine.
>
> I have applied for {Role} ({job link or ID}) and I am in the 2027 your college batch. I am a backend
> intern at your employer in your current city (Django, Celery, Redis) and I maintain Example Project, an open-source
> repo with 15 contributors.
>
> If you are open to it, could you refer me or flag the application to whoever runs hiring for that
> team? Here is a blurb you can paste: "{Name}, your college CSE 2027, backend intern at your employer
> working in Django and Celery, maintainer of the Example Project repo (15 contributors). example.com".
> I will send my resume the moment you want it. If it is not a good time, no stress, glad to be connected.

**Follow-up (one, 4 to 5 business days later).**
> Hi {Name}, following up once on {Role}. Since I wrote, {one new true thing: a merged PR, a fix to
> something of theirs, an answer to their changelog}. Still glad to send the resume or code. If the
> seat has closed, no worries.

## Measure it (this is the only way we get real numbers)

Our tracker has 40 rows: 27 sent, 3 rejected, 1 in screening (an inbound invite after an application),
and no replies to a cold email yet. That sample is too small to rank templates, so we log what we need
and decide at 30 sends.

For every send, record: template id, channel (email, LinkedIn invite, stage-2 ask, X DM), recipient role
(founder, CTO, engineer, recruiter, alumnus), word count, weekday and local hour, whether an artifact was
linked, reply (yes or no), days to reply, and outcome. Review per template and per recipient role after 30
sends, and drop what does not beat the baseline.

## Sources

- Relocate Me Substack, "What Developers Can Learn from the Guy Who Landed Multiple YC Jobs" (2025-08-05)
  for the Moondream and Happenstance email analysis.
- github.com/thegauravmahto/claude_email_skill (a deconstruction of the Soham email, unverified).
- Let's Code, "complete guide to asking for referrals on LinkedIn and sending cold emails" (2026-05-19).
- JobRise, "How to write a cold email to a recruiter" (2026-02-11), marketing for its own generator.
- Boomerang (2016) and UMass and {Company} Research, SIGIR 2017, on email length.
