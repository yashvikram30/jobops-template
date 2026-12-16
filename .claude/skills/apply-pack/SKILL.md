---
name: apply-pack
description: Assemble the final application pack for one company — every form field answered (identity, links, knockouts, custom questions), final resume, cover note — as pack.json for the JobOps Chrome extension to autofill. Use as the last step before the user opens the application form.
---

# Apply Pack

**First step (the user, 2026-12-02):** run `node scripts/company-playbook.mjs brief <company>` and follow its rules, referral contacts and sequence before anything else; record the outcome with the same script afterwards.

Inputs: dossier.md, final resume.md (must already be ats-score ≥ 80), outreach.md,
cover-letter.md (run /cover-letter first if the form has a letter or long "why us" field),
`profile/facts.yaml`, `profile/learnings.md` (its "form questions seen" section extends
the staples below). Output: `applications/{company}/pack.json`.

## pack.json shape (the extension consumes exactly this)
```json
{
  "company": "acme",
  "role": "Backend Engineer",
  "generated": "2026-07-18",
  "identity": {
    "first_name": "the user", "last_name": "Surname", "full_name": "Your Name",
    "email": "you@example.com", "phone": "+00 00000 00000",
    "location": "your current city, Japan", "city": "your current city", "country": "Japan",   /* FORM fields stay your current city until 25 Dec 2026; only the resume header says your city, India */
    "linkedin": "https://linkedin.com/in/your-handle", "github": "https://github.com/your-handle",
    "portfolio": "https://example.com", "twitter": "https://x.com/your-handle"
  },
  "resume_file": "your_name_resume.pdf",
  "cover_letter_file": "cover-letter.pdf",
  "answers": [
    { "match": ["why.*(company|us|here)", "interested in"], "text": "..." },
    { "match": ["sponsor", "visa", "work authoriz"], "text": "..." },
    { "match": ["start date", "available"], "text": "..." },
    { "match": ["salary", "compensation"], "text": "..." },
    { "match": ["tell us about yourself", "about you"], "text": "..." },
    { "match": ["proudest|impressive|project"], "text": "..." },
    { "match": ["cover letter", "additional information", "anything else"], "text": "<from cover-letter.md>" }
  ],
  "notes_for_user": ["anything needing his judgment before submit"]
}
```

## Rules
- **Attach the right file** (the CV is retired, the user 2026-10-14): `your_name_resume.pdf` in the resume slot (the name is a rule, the user 2026-12-15) and
  `cover-letter.pdf` in a letter slot. If the form asks for a "CV" and has one slot, upload `resume.pdf` and say
  so in `notes_for_user`. If it has a text field for a letter or "why us", paste the text of `cover-letter.md`.
  The extension fills fields; the file upload is his.
- Every custom answer: the user's voice (profile/voice.md), specific to this company (from
  dossier), 1 checkable number/link where natural, honest per facts.yaml knockout_answers.
- **These answers get autofilled and submitted as the user's own words, so voice.md is binding —
  especially rule 7: no em dashes (—) in any answer text.** They're the clearest AI tell on a
  form. Use commas, periods, or parentheses instead. Read each answer back and ask "does this
  sound like the user typed it, or like a model generated it?" Rewrite until it's the former.
- `match` entries are case-insensitive regexes the extension runs against form labels.
  Anticipate the actual questions from the posting if visible; include the six staples above
  always.
- Anything uncertain (phone, compensation number, references) goes into `notes_for_user`
  instead of a guessed answer.
- Remind the user at the end: extension fills, **he reviews every field and clicks submit**.
