---
name: tailor-resume
description: Generate a resume tailored to one specific posting using What/How/Impact bullets and the right framing (backend/data-infra vs full-stack vs web3), then run a drafter→reviewer improvement loop until /ats-score passes 80+. Use when preparing a resume for a specific company or JD.
---

# Tailor Resume

Inputs: `applications/{company}/dossier.md`, the JD text, `profile/facts.yaml`,
`profile/learnings.md` (apply any "what converts" evidence to framing choices),
`resumes/base.md` — **the house format and the content floor. Start by copying it, then
re-angle. Never write a resume from scratch.**
Output: `applications/{company}/resume.md`, then
`node scripts/resume-pdf.mjs applications/{company}/resume.md`, which writes `your_name_resume.pdf` next to it (the attached file is always named that, the user 2026-12-15).

## Format contract (non-negotiable — `resumes/base.pdf` is the reference render)

Section order, always, all of them present:
**Education → Experience → Projects → Technical Skills → Achievements.**
Dropping a section to make room is what tanks the score — Achievements is where the hackathon
placements, open-source merges and a hackathon/a hackathon roles live, and automated scorers read that
section for leadership/drive signal. Cut *bullets*, never sections.

Markdown conventions `resume-pdf.mjs` renders (copy them exactly from base.md):
- `# Your Name` then `> email | [LinkedIn](…) | [GitHub](…) | [X](…) | [Portfolio](…)`
- `### Org or Project @ Dates` — the ` @ ` pushes dates to the right margin
- `*Job title*` on the line under an org; `*Title* @ *CGPA: 0.00*` for two-column subtitles
- Projects: `### Name | [Live](url) | *Stack, comma, separated* @ Year`
- Skills: three bold-labelled lines (`**Languages:**`, `**Frameworks & Libraries:**`,
  `**Tools & Databases:**`), plus a fourth `**Web3:**` line only when the JD is web3 — reorder within each line so JD-relevant tech comes first.

**No summary/objective paragraph.** The base has none. A floating paragraph under the
contact line parses as a stray text block and reads as generic AI filler. Do the tailoring
in the bullets and the skills ordering, not in a mission statement.

Typography is fixed and not a tailoring lever: 10pt Computer Modern (CMU Serif, vendored in
`assets/fonts/`), matching the user's own LaTeX resume. Never change font or size in the script
to make something fit.

One page, enforced by `resume-pdf.mjs`: it compresses whitespace in 5% steps until the PDF
is one page and prints how far it went. If it reports below ~85%, or warns that it's still
2 pages, the resume is over-stuffed — cut the weakest project bullet, never a section.
Keep project stack lists to ~5 items so the `Name | Live | *stack*` row stays on one line
next to its date.

## Bullet rules

- **Every bullet starts with a strong past-tense action verb.** Architected, Engineered,
  Built, Shipped, Designed, Implemented, Developed, Created, Reduced, Secured, Won.
  Never open with a noun phrase ("RAG pipeline that turns…", "3-service backend with…") —
  that is the single biggest automated-score penalty and it is what dropped the aircfo draft.
- **No verb twice.** Scan the whole document before finalizing; if "Built" opens three
  bullets, two must change. Repetition is scored explicitly by real ATS graders.
- **What / How / Impact in every bullet**: what it was (assume zero context), how (actual
  languages/frameworks inline), impact (users, money, numbers). Bold the numbers and the
  proper nouns a recruiter scans for — that's the base.md house style.
- Max 3–4 bullets per role or project. Cut anything not matching THIS role.
- **your employer bullets follow `facts.yaml` `experience[0].work_status` (the user, 2026-12-11).** Pick from the items marked `done` (data versioning, refresh v2, the SERP service, geolocation proxy routing, the billing and security fixes and the rest); write `in_progress` items as "working on", leave `proposed` out unless the seat values it, never use `dropped`. Prefer the items that fit the posting (data seats: data versioning, the SERP pipeline, refresh v2; AI seats: the LLM semantic checker; backend or security seats: the billing and XSS fixes).
- **Numbers: only ones that are in `profile/facts.yaml`.** the user's earlier resume and site carried
  percentages and counts that were never measured, and `facts.yaml` `banned_claims` lists them.
  A bullet with no number is fine if it names a concrete mechanism or a checkable artifact
  (a repo, a merged PR number, a placement). Never invent a percentage, multiplier or count to
  satisfy a scorer. If a bullet reads weak without a number, name the mechanism better instead.

## Tailoring levers (use these, not prose)

1. **Which projects appear**, and in what order — lead with the one closest to the JD.
2. **Which 3–4 bullets survive** per entry, and which clause inside each leads.
3. **Framing** — pick ONE per company from the dossier ("Which framing wins here") and use
   that project's `framing`/`backend_framing` lines from facts.yaml. Same true work,
   framed for the reader — never fabricate.
4. **Keyword surfacing** — mine the JD for hard skills a recruiter would search ("Django",
   "Celery", "Solana"; never add a skill in `facts.yaml` `skills.avoid_claiming`); make sure each *true* one appears in its exact searchable form, in the
   Skills line and ideally once inside a bullet. No stuffing — the real ATS failure mode is
   being unsearchable, not low density.

## The loop (drafter → reviewer, minimum 2 rounds)

1. **Draft** from base.md against the JD.
2. **Review as a skeptical recruiter** doing an 8-second pass: what's the first line they hit?
   Anything generic, unquantified, or irrelevant to this JD? List concrete edits.
3. Apply edits, run `/ats-score` against the JD, render the PDF, confirm one page.
4. Repeat until ats-score ≥ 80 AND the reviewer pass has no remaining edits. Log each
   round's score in `applications/{company}/log.md`.

Never invent experience, dates, or numbers. Everything must trace to facts.yaml or
stories.md; if something useful is missing from those files, ask the user and add it there first.

**Date guardrail:** your employer is treated as completed (the user, 2026-12-14): always "July 2026 – December 2026", never "Present", bullets in the past tense. your previous employer was
a **remote contract**, 14 Aug 2025 to 14 Nov 2025, and never reads "Present" and never reads
"your current city". The resume header location is your city, India (the user, 2026-10-14; `facts.yaml` `resume_header_location`). Forms still say your current city, Japan. Copy date ranges from
`resumes/base.md`; if a draft disagrees, the draft is wrong.

**Then make the cover letter, not a CV (the user, 2026-10-14).** The CV is retired. Every job gets a
`cover-letter.md` and `cover-letter.pdf` alongside this resume, written by `/cover-letter`. Run it right after the
resume is final so the two agree on framing; log it in the same `log.md`.

**Run `node scripts/pack-check.mjs {company}` once the PDF is rendered.** It enforces this file's format
contract, the banned-claims list, the Rust and Anchor exclusion, duplicate verbs and PDF freshness for you.

**Banned-claims check (run before rendering):** grep the draft against `facts.yaml`
`banned_claims`. Any hit (the 60% onboarding figure, 5+ networks, 20+ DeFi protocols, any ExampleApp
refresh percentage or multiplier, "users" for Example Project, prize amounts) is a blocking error.
