---
name: x-scout
description: Scout X (Twitter) for real hiring posts via the user's logged-in Chrome session — hiring-intent search, founder threads, and the warm channel — then triage each post for whether the company is actually hiring or just farming engagement, check the company is worth working for, and draft the DM. Also handles person-first DMs (lens 5) when the user hands over an interesting profile with no hiring signal at all. Use when asked to check X/Twitter for jobs, find hiring posts, DM someone on X, or work the X channel.
---

# X Scout

X is a real hiring channel, but it has the worst signal-to-noise of anything in this pipeline.
Two measured facts from building this skill, both of which drive the design:

1. **Topic keywords fail.** A query built on `"hiring" + "ai agents"` returned 1 real hiring
   post in 6 — the rest were people posting *about* AI agents. A query built on
   **hiring-intent phrase + role noun** returned 5 in 5.
2. **The top result was fake.** In that clean run, one account had posted three different
   "We're hiring" posts in four hours — a healthcare SaaS, an unnamed "early-stage startup",
   and an insurance company. That is not an employer. That is an aggregator account farming
   replies. This is the normal case on X, not an edge case.

So this skill is two skills stapled together: **find the posts**, then **prove the post is
real** before a single minute goes into a DM.

## Hard rules (read before touching the browser)

Same posture as `/linkedin-scout` — this runs on the user's real, logged-in account.

- **Manual/on-demand only. Never wire this into a cron.** HN and RSS are public
  unauthenticated reads; X is his identity and his ~1000-follower audience.
- **One search at a time, read like a human.** Navigate, extract, decide, move on. Never
  script a loop that opens dozens of profiles back to back.
- **Never post, reply, follow, like, or send a DM.** Copilot, not autopilot. Everything this
  skill produces is a draft for the user to send himself.
- **Stop immediately on any CAPTCHA, rate-limit screen, or "verify it's you" prompt** and
  tell the user. Do not attempt to solve it.
- **Never enter credentials.** Use the session that's already open.

## Step 1 — search

Navigate to `x.com/search?q={encoded}&f=live` (`f=live` is Latest; without it you get the
algorithmic "Top" tab, which buries fresh posts). Extract the timeline with `javascript_tool`
rather than `get_page_text` — `get_page_text` returns only the first article. This works:

```js
[...document.querySelectorAll('article[role="article"]')].map(a => ({
  handle: (a.innerText.match(/@[A-Za-z0-9_]+/) || [''])[0],
  time:   a.querySelector('time')?.getAttribute('datetime') || '',
  link:   [...a.querySelectorAll('a[href*="/status/"]')].map(x => x.href)
            .find(x => /\/status\/\d+$/.test(x)) || '',
  text:   a.innerText.replace(/\s+/g, ' '),
}))
```

Scroll and re-extract to page further; dedupe on the status link.

**Wait before extracting.** Right after `navigate` the timeline has not rendered and the snippet
returns `[]` (measured 2026-10-04: empty at once, 6 posts after a 4-6s wait). Wait 4-6s, then
extract. An empty array on a first read is a timing problem, not "no matches"; screenshot to
check before concluding anything.

**Query design — the rule is intent phrase AND role noun.** Never search a bare technology.

```
("we're hiring" OR "we are hiring" OR "looking to hire" OR "join us as" OR "hiring our first")
("new grad" OR "intern" OR "backend engineer" OR "full stack engineer" OR "software engineer" OR "solana developer" OR "web scraping engineer")
(remote OR india OR "visa sponsorship" OR relocation)
-is:retweet -filter:replies
```

Operators confirmed working as of July 2026: `from:` `to:` `"exact phrase"` `OR` `-term`
`min_faves:` `min_retweets:` `min_replies:` `since:` `until:` `filter:links` `filter:images`
`-filter:replies` `-is:retweet` `lang:en`. Useful additions:

- `since:YYYY-MM-DD` set to ~7 days back — day-one applications are the whole thesis.
- `min_faves:3` as a light bot filter. Don't go higher: **real founder hiring posts often have
  single-digit engagement**, and the viral ones are usually the aggregators. High engagement
  is a *weak negative* signal here, not a positive one.
- `-"DM me" -"comment interested" -"repost this"` strips the engagement-bait template
  directly. This one query edit removes most of the noise.

**Breadth: run the rotating plan first.** One fixed query set finds the same few posts every time.
`node scripts/query-plan.mjs --channel x --grok` prints 5 Grok prompts (raw X queries ANDed too many groups and returned nothing, so X runs through Grok): **India internships, India full-time / new grad, remote** (always), plus the two stalest of visa/relocation, Europe, Gulf, Asia, Canada and Australia/NZ (the user, 2026-10-13: India and remote first, US dropped). Each prompt carries the whole place list and every role family, states its own walls (no US-only remote, no citizenship-required, no fluent-local-language, no Rust) and fixes the output line format so it can be read at a glance. Wording and which places lead rotate on every visit, with a log so the next run starts with the stalest cells. Run each
one at a time, in order, and read it before the next (never in parallel; the cap is 15 a run).
The four lenses below come on top of it.

Run four lenses, separately:

1. **Founder hiring posts** — the query above, varying the role nouns across the user's framings
   (web3 / backend-infra / AI-agent, per `facts.yaml`).
2. **"Who's hiring" threads** — search `("who's hiring" OR "hiring thread") lang:en` plus VC
   and accelerator accounts that run them. The *replies* are the leads. Open the thread and
   extract replies; each reply is a separate company.
3. **The warm channel.** This is the highest-conversion lens and the most-skipped. The one
   well-documented "got hired on X" pattern is not viral posting — it is a person seeing a
   post from someone they *already talked to* and DMing them. So search
   `from:{handle} (hiring OR "join us")` across accounts the user already interacts with, and
   check `inbox/network.md` for overlap. A warm X contact beats a cold DM the same way
   `/network-scout`'s referral path beats `/outreach`.
4. **Inbound.** the user has 2,700+ followers (per his resume; re-check the live count) and writes technical threads and a system-design series. Search
   his own mentions (`to:your-handle` and `@your-handle`) for anyone who has already asked what he's
   working on — those are warm and free. Note them; don't act on them.
5. **Person-first.** See below. No post required, no hiring signal required.

## Grok pass — a second discovery path, run after the search lenses

Grok (`x.com/i/grok`) has live X search built in and runs its own query set, so it surfaces
posts the four lenses' fixed queries miss. the user asked for it as part of every X run (2026-10-04).
Tried the same day, measured: **one prompt, ~65s, 5 posts, 5 of 5 real** (opened each status
link; two spot-checked in full), but only 1 of 5 fit his level. Grok dropped every scraping /
infra / Solana hit as an aggregator, so treat it as a **precision tool with low recall**, not a
replacement for the live-search lenses.

**Mechanics (same hard rules as above: his logged-in session, one query at a time, never post):**

1. Navigate to `x.com/i/grok`. First visit shows a "One Grok, everywhere / link accounts" dialog:
   click **Not now**. Never "Agree and continue": that accepts a third party's terms and links
   his accounts, which is his decision, not a scout's.
2. Click the prompt box, **paste or type the prompt in one go, then Return**. (Typing through
   the extension has dropped characters; Grok copes, but keep the prompt short enough to survive.)
3. It runs several searches itself. **Poll at 10s steps, up to ~2 minutes**: `get_page_text` on
   `/i/grok` returns only the question and a status line until it finishes ("Thought for Xs").
4. Read the answer with `get_page_text` on the Grok page. The final list is in the `<main>` text.

**Prompt template** (swap the role nouns per framing in `facts.yaml`; keep the 7-day window):

```
Search X for posts from the last 7 days where a founder or engineer says they are hiring a
{role nouns}, {remote or India or visa sponsorship}, ideally {web scraping, data infrastructure
or Solana/Solidity}. Skip engagement bait (DM me, comment interested, repost) and aggregator
accounts. For each post give: handle, company, role, location or remote status, post date, and
the direct x.com status link. List up to 15.
```

The script's own prompts (above) supersede this template: they add an explicit date window, the
walls per place, level words, and a fixed one-line output format with a "never invent a link" rule.

Useful second prompts: "which of these accounts has posted hiring posts for unrelated companies"
(pre-triages L3), and "what has {handle} posted about hiring in the last 30 days" (warm channel).

**Grok output is a hypothesis, never a lead.** Every row still goes through Step 2:

- **Open every status link.** `get_page_text` returns nothing on a status page; extract with the
  `javascript_tool` snippet from Step 1 (first `article` is the post, the next is the thread).
  A link Grok returns that 404s, or whose text says something else, is dropped and noted.
- Compare Grok's date, role and location to the live post, and grade on the post's text.
- **Apply the fit gate before any research.** Of 5 real posts, the fits were: Staff level (drop),
  5+ years (drop), senior and US-only remote (drop), frontend intern via a {Company} Form (C at
  best), generic multi-role careers page on a 36-view post (C). Level and years are stated in
  the post; read them and move on.
- Dedupe against `inbox/leads.md` as with every other X hit. Source tag is `X (Grok):`.
- If Grok shows a login wall, rate-limit message or "verify" prompt, **stop**, report the Grok
  pass as blocked, and carry on with the other lenses. Never enter credentials.

## Lens 5 — person-first DMs (the profile *is* the lead)

Lenses 1–4 all start from a post. This one starts from a **person**: the user sees an interesting
profile (investor, founder, protocol dev, ecosystem lead) and wants his name in their head
regardless of whether they're hiring today. The DM is cheap, the timeline is long, and the
asymmetry is the whole point: a job posting is a one-week window, a person who remembers you is
a two-year one. Accept this lens whenever the user hands over a handle, even with nothing else.

**It is not the same message as a hiring-post reply, and treating it like one is how it fails.**

- **Never ask "are you hiring".** Cold-asking a stranger for a job invites a no, and a no closes
  the channel for a year. Ask something they can answer without deciding anything about him.
- **The ask scales to what they control.** A founder controls a seat, so it's fine to say he's
  looking. An **investor or ecosystem/BD person controls a list**, not a seat: the ask is
  "if a portfolio company needs someone who writes X, put me on that list", which costs them
  one forward and no commitment. Never pitch an investor as if he were raising, and say
  explicitly that he isn't — VCs read every cold DM as a pitch by default.
- **Lead with the artifact, not the introduction.** They have no reason to care who he is yet;
  they might care that Example Project grounds an LLM's answer in real statute text, or that a Solana NFT marketplace he worked on mints hundreds of NFTs from one XLSX upload.
- **Pick the artifact off their thesis, not off his ranking.** Web3 investor → Legacy (a hackathon) or example-sdk (Sui).
  Data / dev infra → the ExampleApp refresh redesign. Legal / civic tech → Example Project (stars, forks,
  contributors; never "users").
- Same mechanics as any DM: three to five sentences, one number, live link, no em dash, end on
  a question or an offer, never "looking forward to hearing from you".

**Verify the affiliation before writing, because an X bio is a self-assigned title.** For a
person-first target the checks are about the *org*, not the post:

- Open the org's own site and its own X handle. **A mismatch between the handle in their bio and
  the handle on the fund's site is a real finding** and usually means the bio names a
  differently-scoped entity, or one that no longer exists in the shape claimed.
- **Check when the org last posted.** A fund whose account has been silent for two years has no
  live deal flow, therefore no portfolio-hiring list to be added to, therefore the DM is worth
  four sentences and not forty. This is the single highest-value check in this lens.
- **Yap-score accounts.** A pinned post celebrating Wallchain / Moni / Kaito scores, "smart
  followers", or airdrop-farming metrics means the account is optimised for crypto-Twitter
  engagement rewards. That is not disqualifying on its own, but it downgrades how much the
  stated title is worth and it means the reply rate is a lottery. Note it, keep the DM short,
  and never build a plan around the reply.
- Thin original timeline (mostly reposts) → they are a reader, not a poster. A short DM lands
  better than a long one, and a public reply is pointless because nobody is watching.

Tier these the same L1/L2/L3 way, with one difference: **for person-first targets the tier sets
the message length and the expectation, not whether to send.** Only L3 safety hits (step 4) stop
a send outright. Record the tier and the reason so a later run doesn't redo the research.

**Output** → the draft goes in `inbox/replies.md` (no company folder; there's no application
here) and the person gets a line in `inbox/network.md` under `## X contacts (person-first)` so
the relationship is tracked across channels and nobody gets DM'd twice. No `applications/`
folder, no tracker row, no follow-up clock: **this lens has no follow-up.** One DM, then leave
it. A second unprompted DM to someone who never replied is the exact move that burns a contact
permanently.

## Step 2 — legitimacy triage (do this before any research)

Grade every hit **L1 / L2 / L3** before spending research time. The single most useful check
is one click: **open the poster's profile and look at their recent posts.**

**L3 — discard, don't research.** Any one of these is enough:
- The same account has posted multiple "we're hiring" posts for *unrelated* companies. That's
  an aggregator or a lead-gen account, not an employer. (Observed directly: three unrelated
  hiring posts in four hours from one handle.)
- "DM me for details" / "comment 'interested'" / "repost + follow to apply" — the mechanic
  exists to farm follows and replies. Real hiring posts link to a JD or name an email.
- No company named anywhere in the post or bio.
- A recruiter account with no named client.

**L2 — real-looking, unverifiable.** A named company but a thin or unreachable footprint.
Worth a DM, not worth deep research. This is the case the user asked about explicitly: **draft
the DM anyway** — the cost of a DM is two minutes, and an unverifiable early-stage company is
sometimes just an early-stage company. Grade it C, mark it `L2 (unverified)` in the lead line
so the reason is on the record, and keep the DM short: a lead you can't research doesn't earn
a long message.

**L1 — verified employer.** Treat as a real lead. Signals:
- The poster is a founder/employee *of the named company* per their bio, and the company
  account exists.
- The post links to a real JD, careers page, or ATS (Ashby/Greenhouse/Lever/join.com).
- The post names a specific problem and specific stack rather than a generic role blurb.
- Account age and posting history are consistent with the company's existence — a founder
  account created last month for a company claiming Series A is a contradiction.

## Step 3 — is the company worth working for

Only for L1 and promising L2. Reuse the pipeline instead of inventing checks:

- Company site + GitHub → `gh-tools/recon.mjs {org} --out` gives real commit activity. A
  "fast-growing team" with a dead repo is a data point.
- Cross-check funding claims against the sources `/signal-scout` already uses. If they claim a
  raise, it should be findable.
- Check the company against `inbox/leads.md`, `inbox/signals.md`, and
  `applications/targets.md` before adding — X posts frequently duplicate roles already found
  on HN or WaaS. If it's already tracked, note `⚠ already in leads.md as "..."` and stop.
- Then hand off to `/company-research` for anything graded A/B.

## Step 4 — safety (this one is specific to the user)

the user has public Solana/Solidity/Sui projects and a wallet-adjacent portfolio. That is the exact
profile targeted by the fake-recruiter attack that runs on X and Telegram: a "recruiter" DMs
about a crypto role, then sends a take-home that asks you to clone a repo and run it. The repo
is the payload. This is now one of the largest single categories of crypto theft.

**Hard rules, no exceptions:**
- **Never clone, install, or run anything sent by a recruiter or DM contact**, and flag it to
  the user in bold whenever an inbound conversation heads that way. No legitimate company needs
  you to run their binary to interview you.
- Treat "move this to Telegram/WhatsApp" as a **major** red flag, not a preference.
- Treat urgency ("final call in 30 minutes", "start Monday") as a red flag.
- Unrealistic comp with a vague JD, or a recruiter reachable only at Gmail/Telegram → L3.
- Never share a wallet address, seed phrase, or private key. Obviously — but the attack works
  by arriving inside a conversation that already feels real.

Anything matching these gets logged as L3 with the reason, and the user gets told plainly.

## Step 5 — output

**Leads** → `inbox/leads.md`, standard format, source `X:`, with the tier on the record:

```
- [ ] **{Company}** — {role} | {A-F} | posted {date} | X: {post URL} | why: {one line, incl. L1/L2 tier and how it was verified} | founder/HM: @{handle}
```

**The DM draft** → `applications/{company}/outreach.md` for A/B leads, or `inbox/replies.md`
for L2 one-offs not worth a folder yet. Follow `/outreach` and `profile/voice.md`, plus what
the channel demands:

- **Three sentences.** X DMs are read on a phone, next to fifty others. Founders who hire from
  DMs consistently describe the same shape: who you are, what you've built that's relevant,
  what you want — nothing else.
- **One checkable artifact**, per the ground rules, with a live link. For a data/scraping or
  backend company that's the ExampleApp refresh redesign (mechanism, no percentage); for web3 it's
  Legacy or a Solana program; for open-source-minded teams it's a merged PR by number. Only a
  number that is in `facts.yaml`. Pick the one that matches *their* problem.
- **Reference the actual post.** The DM should be impossible to have sent to anyone else.
- **No em dashes** (`—`) anywhere in the draft. Banned punctuation, top AI tell, and it stands
  out badly in a short DM.
- **No pitch close.** End with a question or an offer, not "looking forward to hearing from you".
- If their DMs are closed, draft a public reply instead and say so — and note that replying in
  public to a hiring post is itself pipeline work under the CLAUDE.md replies rule.

At the end of the turn, tell the user: what was found, what tier each lead got and why, where the
drafts are, and that they are his to review and send. Nothing goes out automatically.

## Cadence

On-demand. One pass = the four lenses, a handful of searches each, the Grok pass, triage, and
drafts for the survivors. Stop and summarize rather than crawling indefinitely. If a run produces zero L1
leads, say so plainly — that is a normal outcome on X and a real result, not a failed run.

## Run log

At the end of every run, record it for the board's Report tab: `node scripts/log-run.mjs "X" ok|partial|failed --note "why, if not ok"`.
