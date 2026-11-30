---
name: tailor-cv
description: RETIRED on 2026-10-14. Do not run. The CV was replaced by a cover letter for every job; use /cover-letter instead.
---

# Tailor CV (RETIRED 2026-10-14)

> **Do not run this skill.** the user replaced the CV with a cover letter for every job. Use `/cover-letter`.
> The rest of this file is kept only as history of how the CV was built.

**Every job gets both documents** (the user, 2026-10-08): `resume.pdf` (one page, the default) and `cv.pdf`
(up to two pages, the full record), each tailored to that company. Same truth, two lengths.

Inputs: `resumes/cv-base.md` (the complete verified record, **start by copying it and cut, never write
a CV from scratch**), the company's `dossier.md` and its tailored `resume.md` (so the two agree on
framing), `profile/facts.yaml`, `profile/learnings.md`.
Output: `applications/{company}/cv.md`, then `node scripts/resume-pdf.mjs applications/{company}/cv.md --pages 2`
(the same renderer as the resume: same Computer Modern face, same single column, ≤ 2 pages).

## What a CV is here, and why this layout

A resume is the one-page pitch. A CV is the fuller record: the same facts with the detail a resume
has to drop. Layout was chosen on evidence (checked 2026-10-08): a **single column with standard
headings and no sidebar, icon, photo or colour block** parses cleanly in applicant-tracking
systems; early-career applicants in **India, France and the rest of Europe are expected to send 1 to
2 pages**; **Singapore employers prefer one page** (so there the resume is primary and the CV is the
second file). Section order, fixed: **Profile → Education → Experience → Projects → Technical Skills →
Open Source, Writing and Content → Hackathons → Leadership and Activities → Availability.**

## Step 0: the company keyword pass (required for every CV, the user 2026-10-10)

Before touching the CV, search for what is relevant to **this** company and decide what the CV can
truthfully say about it. Do not rely on the role title alone. Sources, in order: the posting or JD text,
the dossier ("their vocabulary", "architecture"), `tech-read.md` (what they actually run), the company's
own site, docs and careers page, and the X post or HN comment the lead came from. Then:

1. **List the keywords** a recruiter or ATS would search for this company: languages, frameworks,
   data stores, infra, domain terms (for example "RAG", "agents", "voice", "multi-tenant", "workflow
   orchestration", "web scraping", "wallets"), and the level words they use (intern, new grad, 2027).
2. **Keep only the true ones.** A keyword goes into the CV only if it traces to `facts.yaml` or
   `stories.md` and is not in `skills.avoid_claiming`. A keyword the user does not have is not added; if it is
   a real gap, say nothing about it (the email or reply handles honesty about gaps).
3. **Surface each kept keyword in its searchable form**, in three places: the Skills line (exact
   spelling, relevant ones first), the Profile paragraph, and ideally once inside the bullet where he
   actually used it. No stuffing; one natural mention is enough.
4. **Add company-relevant things he has done**, not company flattery: reorder or add the experience
   bullet, project or hackathon that matches their domain, and where a bullet has a true clause that
   connects to their product (for example Example Project's grounded citations for an agents-and-knowledge
   company, the ExampleApp page-monitoring work for a monitoring or scraping company), lead with that
   clause. Name the domain term they use if it is accurate for what he built.
5. **Mirror at most one phrase from the company's own writing**, in the Profile only (unchanged rule).
   Keywords are different from mirrored phrases: keywords are skills and domain terms, and there can be
   several.
6. **Log it.** In `log.md` add a line `CV keywords: {the kept list}; dropped (not true): {the list};
   sources read: {which}`. If nothing about the company could be read, say so rather than guessing.

## The tailoring levers (use these, not prose)

1. **The Profile paragraph is the one place that is rewritten per company**, 2 to 3 sentences: the
   facts first (final-year, your college, 2027, about six months professional), then the framing that
   matches the role (backend and data-infra, full-stack, GenAI applications, web3), from the
   dossier's "which framing wins here". No flattery, no adjective without a fact behind it, and **at
   most one phrase mirrored from the company's own writing**.
2. **Order, then cut.** Reorder Experience bullets and Projects so the closest match to this role comes
   first; cut the least relevant bullets or whole projects, but **keep the CV at about 1.7 to 2 pages**
   (a CV that renders as 1 page plus three lines is worse than either). Never cut a section.
3. **Skills lines**: reorder inside each line so this role's technologies come first; never add a skill
   that is in `facts.yaml` `skills.avoid_claiming`.
4. **Hackathons stay the full, honest record** (placements AND the ones without one). Prize amounts
   are private and never appear.
5. **Availability is tailored to where the job is** (a CV is where the knockout answers live):
   - India: "free from 26 December 2026, internships from January 2027, full-time after graduation".
   - Singapore, France, UK, anywhere abroad: say plainly that he is an Indian citizen who needs a
     work pass or visa, and (France) that a convention de stage from his institute is required.
     Never claim a right to work outside India.
   - your current city until 25 Dec 2026 is always stated.

## Which file goes where (the rule the other skills follow)

| Situation | Attach |
|---|---|
| Form or email asks for a "CV", or the company is in France, the UK or elsewhere in Europe | **cv.pdf** (and resume.pdf if a second file is allowed) |
| Singapore, US, Canada | **resume.pdf** primary; cv.pdf as a second file if allowed |
| India, one upload slot | resume.pdf; cv.pdf if the form says CV or allows two |
| Two upload slots | both |
| Email application | resume.pdf attached; mention a longer CV is available only if the dossier says the reader is technical and curious |

## Guardrails (blocking, same as every generating skill)

- **Truth lives in `profile/facts.yaml`.** Every bullet traces to it or to `profile/stories.md`.
  `banned_claims` and `deliberate_omissions` apply in full: no ExampleApp percentages, no your previous employer
  figures, no "users" for Example Project, no prize amounts, no "5 test suites", nothing from
  `resume_pdf.do_not_reuse`. The cv-base was built to be clean; do not re-add what it dropped.
- **No em dash (—)** anywhere. En dashes in date ranges are fine.
- Banned words: leverage, passionate, thrilled, seamless, proficient, extensive experience, kindly.
- **Date guardrail:** your employer is "July 2026 – Present" only until 25 Dec 2026, then
  "July 2026 – December 2026". your previous employer is a remote **contract**, Aug to Nov 2025, never "Present",
  never "your current city". Current location in the header is your current city, Japan.
- Bullets open with a past-tense verb; avoid repeating an opening verb within one entry.
- Never invent a number. A bullet with no number is fine.

## Checks before you save (run them, show the counts in `log.md`)

```
node scripts/resume-pdf.mjs applications/{company}/cv.md --pages 2      # must say "(2 pages)" or "(1 page)"
pdftotext -f 2 -l 2 applications/{company}/cv.pdf - | wc -l              # page 2 should have more than ~25 lines
grep -c "—" applications/{company}/cv.md                                 # must be 0
```

Also grep for banned claims and numbers not in facts.yaml. **Look at it:** `pdftoppm -r 60 -png cv.pdf /tmp/cv`
and open the PNGs; a CV that splits an entry across the page break, or leaves page 2 nearly empty, gets
fixed before it ships.

## Run the checker

After the CV and resume are rendered, `node scripts/pack-check.mjs {company}` does the checks above (and the
resume's) in one command: em dashes, banned words and claims, Rust and Anchor, duplicate opening verbs,
sections present and in order, one-page and two-page PDFs, stale PDFs. Fix its errors; do not repeat them by hand.

## Log

Add to `applications/{company}/log.md`: `CV: {n} pages, framing {x}, profile line {one-line summary},
cut {what}, availability line {which}`, plus the `CV keywords:` line from Step 0. No ATS score is needed for the CV (the resume carries it).

## Related

`tailor-resume` (runs first, this runs right after) · `apply-pack` (attaches both) · `autoapply`
(the C lane makes the CV in the same cheap, one-pass way as its resume) · `resumes/cv-base.md`
