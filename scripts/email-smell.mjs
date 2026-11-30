#!/usr/bin/env node
/**
 * email-smell: the instant, no-LLM half of the cold-email check (the user, 2026-10-27: "the lifelight cold emails are shit").
 *
 *   node scripts/email-smell.mjs <file.md> [--json]      # lint one email file
 *   node scripts/email-smell.mjs --hook                  # PostToolUse hook: reads the tool call on stdin
 *
 * It flags what a senior engineer or an engineering manager reads as a template, as machine-written, as stiff, as too
 * casual, or as weird, before anyone has to look: AI-opener phrases, empty asks ("let me know the next step"),
 * boilerplate closers, "not just X but Y" constructions, stacked triads, volunteered gaps, unfilled placeholders,
 * flattery, an overlong message, more than one question. It judges nothing about whether the idea is good; that is the
 * `cold-email-critic` subagent (.claude/agents/cold-email-critic.md), which the hook tells the session to run
 * immediately after this prints. Advice only, never a block: the exit code is always 0.
 *
 * The hook fires after any Write or Edit of an email file (outreach.md, cover-letter.md, replies.md, cold.md,
 * referrals.md, handoff.md, creative-brief.md). Edits made through a shell command do not trigger it: run this by hand.
 */
import { readFileSync, existsSync } from "node:fs";
import { basename } from "node:path";

const EMAIL_FILE = /(?:^|\/)(?:outreach|cover-letter|replies|cold|referrals|handoff|creative-brief)\.md$/;

// [regex, severity, label, why a reader winces]
const RULES = [
  [/\bI hope (?:this|you)[^.]{0,40}(?:finds|well)/i, "error", "ai-opener", "the standard machine opener"],
  [/\bI am (?:writing|reaching out) to (?:express|inquire|enquire|introduce)/i, "error", "ai-opener", "templated opener"],
  [/\bI (?:came across|stumbled upon|recently discovered)\b/i, "warn", "ai-opener", "reads as mass-sent"],
  [/\bI wanted to (?:reach out|connect|touch base)/i, "warn", "ai-opener", "throat-clearing"],
  [/\bI am writing to apply\b/i, "warn", "template", "every fresher email opens this way"],
  [/\b(?:thrilled|excited|delighted|honou?red|passionate|eager|keen)\b/i, "error", "enthusiasm", "unbacked enthusiasm; banned in voice.md"],
  [/\b(?:leverage|synergy|seamless(?:ly)?|cutting-edge|game-?changer|best-in-class|robust|dynamic|fast-paced|state-of-the-art|holistic)\b/i, "error", "buzzword", "corporate filler"],
  [/\b(?:delve|tapestry|testament|landscape|realm|navigate the|in today'?s|ever-evolving|at the intersection)\b/i, "error", "ai-word", "words models overuse"],
  [/\bperfect(?:ly)? (?:fit|match|aligns?)\b|\balign(?:s|ed)? (?:perfectly|with your)\b/i, "error", "flattery", "claims fit instead of showing it"],
  [/\b(?:kindly|esteemed|respected sir|revered|humbly)\b/i, "error", "stiff", "stiff or servile"],
  [/\bI would (?:love|be grateful|be honou?red|be happy) to\b/i, "warn", "soft", "soft language where a plain statement works"],
  [/\bThank you for your (?:time|consideration)(?: and consideration)?\b/i, "warn", "boilerplate", "form-letter closer; fine once, empty as a habit"],
  [/\b(?:let me know|tell me|inform me) (?:the |about the )?next step/i, "warn", "empty-ask", "'next step' is not an ask a busy person can answer"],
  [/\bplease (?:consider|review) my (?:application|profile|resume)/i, "warn", "empty-ask", "asks for attention, offers nothing"],
  [/\b(?:what(?:'s| is| are)?|how (?:long|much)|could you (?:please )?(?:let me know|tell me|share)|can you (?:please )?(?:tell|share|let me know)|is (?:it|the (?:seat|role|internship|position)) )[^.?!]{0,60}\b(?:stipend|salary|pay(?:ing|ed)?|paid|start date|joining date|duration|how long the internship|how many (?:openings|positions))/i, "error", "logistics-ask", "never ask start date, duration or pay in a cold message (the user, 2026-11-06): sound eager, propose value, ask for a trial task or to send the resume"],
  [/\b(?:hey|hiya|yo|bro|guys)\b|!!|\blol\b|[\u{1F300}-\u{1FAFF}]/iu, "warn", "informal", "too casual for a first message"],
  [/\bnot (?:just|only|merely) [^.]{3,60}(?:,| but| –| -) (?:but )?(?:also )?\w/i, "warn", "ai-rhythm", "'not just X but Y' is a machine cadence"],
  [/\bit(?:'s| is) not [^.]{3,50}[,;] it(?:'s| is)\b/i, "warn", "ai-rhythm", "'it's not X, it's Y' is a machine cadence"],
  [/\bwhether you(?:'re| are)\b/i, "warn", "ai-rhythm", "brochure phrasing"],
  [/\bI (?:have not|haven't|do not have|don't have|lack|am only|am just)\b|\bno (?:prior )?experience\b|\bsorry\b|\bapolog/i, "warn", "volunteered-gap", "argue the hire, do not confess (sell-yourself rule)"],
  [/\bno stress\b|\ba no is (?:completely )?fine\b|\bif you(?:'re| are) not (?:interested|hiring)\b/i, "warn", "begging", "invites the no"],
  [/\b(?:extensive|proven track record|strong background|deep expertise|expert in|proficient)\b/i, "error", "inflation", "claim words with nothing behind them"],
  [/\[[^\]]{2,}\]/, "error", "placeholder", "an unfilled placeholder is in the text"],
  [/—/, "error", "em-dash", "banned punctuation, the top machine tell"],
];

/** The sendable parts of a file: each `## ` section that has a Subject line or a greeting, or the whole letter. */
export function emailBlocks(text, file = "") {
  const parts = text.split(/\n(?=## )/);
  const blocks = [];
  for (const p of parts) {
    const title = (p.match(/^##\s*(.+)/) || [])[1] || basename(file);
    if (/^##/.test(p) && !/\*\*Subject:\*\*|^(?:Dear|Hi|Hello|Hey)\b/im.test(p) && !/LinkedIn|DM|note|invite|reply/i.test(title)) continue;
    // drop headings, internal notes, address lines, fenced blocks and bracket notes the board never sends
    const body = p.split("\n").filter((l) => !/^#{1,3}\s/.test(l) && !/^(?:Send to|Attach|Channel|Drafts only|Nothing is sent|\*\*Subject:\*\*)/i.test(l.trim()) && !/^>/.test(l.trim())).join("\n").trim();
    if (body.split(/\s+/).length < 25) continue;
    blocks.push({ title, body });
  }
  return blocks;
}

export function lint(text, file = "") {
  const out = [];
  for (const b of emailBlocks(text, file)) {
    const flags = [];
    for (const [re, sev, label, why] of RULES) {
      const m = b.body.match(re);
      if (m) flags.push({ sev, label, why, quote: m[0].slice(0, 80) });
    }
    const words = b.body.replace(/\s+/g, " ").split(" ").length;
    const isLetter = /cover-letter/.test(file) || /letter/i.test(b.title);
    const cap = isLetter ? 200 : 150;
    if (words > cap) flags.push({ sev: words > cap + 50 ? "error" : "warn", label: "length", why: `${words} words; a cold message over ${cap} loses a busy reader`, quote: "" });
    const sentences = b.body.replace(/\n+/g, " ").split(/(?<=[.?!])\s+/);
    const qs = sentences.filter((s) => s.includes("?"));
    if (qs.length > 1) flags.push({ sev: "warn", label: "questions", why: `${qs.length} questions; ask one`, quote: qs.map((q) => q.slice(0, 60)).join(" | ") });
    const triads = (b.body.match(/\b[\w-]+(?: [\w-]+)?, [\w-]+(?: [\w-]+)?,? and [\w-]+/g) || []).length;
    if (triads >= 3) flags.push({ sev: "warn", label: "triads", why: `${triads} lists of three; a rhythm models love`, quote: "" });
    const iStarts = sentences.filter((s) => /^I\b/.test(s.trim())).length;
    if (sentences.length >= 5 && iStarts / sentences.length > 0.5) flags.push({ sev: "warn", label: "all-about-me", why: `${iStarts} of ${sentences.length} sentences start with "I"`, quote: "" });
    const first = (sentences[0] || "").trim();
    if (/^(?:Dear [^,]+,|Hi\b|Hello\b)/.test(first) === false && /^I am [A-Z]/.test(first) && sentences.length > 3 && !/\b(?:your|you)\b/i.test(sentences.slice(0, 2).join(" "))) {
      flags.push({ sev: "warn", label: "no-you", why: "the first two sentences never mention the reader's world", quote: first.slice(0, 80) });
    }
    out.push({ title: b.title, words, flags });
  }
  return out;
}

function render(file, results) {
  const lines = [];
  let n = 0;
  for (const r of results) {
    for (const f of r.flags) {
      n++;
      lines.push(`  ${f.sev === "error" ? "✗" : "·"} [${r.title}] ${f.label}: ${f.why}${f.quote ? ` -> "${f.quote}"` : ""}`);
    }
  }
  return { n, text: lines.join("\n") };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--hook")) {
    let raw = "";
    for await (const c of process.stdin) raw += c;
    let j = {};
    try { j = JSON.parse(raw); } catch { /* not a hook call */ }
    const file = j?.tool_input?.file_path || "";
    if (!EMAIL_FILE.test(file) || !existsSync(file)) return;
    const results = lint(readFileSync(file, "utf8"), file);
    if (!results.length) return;
    const { n, text } = render(file, results);
    const slug = (file.match(/applications\/([^/]+)\//) || [])[1];
    const msg =
      `EMAIL WRITTEN: ${file}\n` +
      (n ? `Instant check (scripts/email-smell.mjs) found ${n} flag(s):\n${text}\n` : `Instant check found no flags.\n`) +
      `Before you tell the user this email is done, run the cold-email-critic subagent on it NOW: Agent with subagent_type "cold-email-critic" ` +
      `and prompt "Critique the outbound message(s) in ${file}${slug ? ` (slug ${slug})` : ""}." ` +
      `Read its verdict. On REWRITE or DO NOT SEND, rewrite the flagged lines (not just the words it quotes), save, and run it again until it says SEND. ` +
      `Then show the user the final email and the critic's one-line verdict. If it asks for something only the user can supply (a true sentence, a fact), say so plainly and leave a marked placeholder.`;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: msg } }));
    return;
  }
  const file = args.find((a) => !a.startsWith("--"));
  if (!file || !existsSync(file)) { console.error("usage: node scripts/email-smell.mjs <file.md> [--json] | --hook"); process.exit(2); }
  const results = lint(readFileSync(file, "utf8"), file);
  if (args.includes("--json")) return console.log(JSON.stringify(results, null, 1));
  const { n, text } = render(file, results);
  console.log(`${file}: ${results.length} message(s), ${n} flag(s)`);
  if (n) console.log(text);
}
main();
