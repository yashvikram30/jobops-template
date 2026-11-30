/**
 * Tests for the one place a job changes state. Every case runs against a throwaway root, so the
 * real leads.md and tracker.md are never touched. Run: node --test scripts/lib/transitions.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { moveJob, previewMove, undoMove, withLock, readJournal, commitEdits, lineHash } from "./transitions.mjs";

const HEADER = "| date | company | role | grade | channel | framing | ats | status | next follow-up | notes |\n|------|---------|------|-------|---------|---------|-----|--------|----------------|-------|";
const row = (company, status, fu = "none") => `| 2026-11-01 | ${company} | Backend | B | email | backend | 80 | ${status} | ${fu} | a note |`;

function fixture({ leads = [], tracker = [], folders = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "jobops-tx-"));
  mkdirSync(join(root, "inbox"), { recursive: true });
  mkdirSync(join(root, "applications"), { recursive: true });
  for (const f of folders) mkdirSync(join(root, "applications", f), { recursive: true });
  writeFileSync(join(root, "inbox", "leads.md"), ["# Leads", "", ...leads, ""].join("\n"));
  writeFileSync(join(root, "applications", "tracker.md"), ["# Application Tracker", "", HEADER, ...tracker, ""].join("\n"));
  const read = (p) => readFileSync(join(root, p), "utf8");
  return { root, read, opts: { root }, done: () => rmSync(root, { recursive: true, force: true }) };
}
const previewHash = (text, name) => lineHash(text.split("\n").find((l) => l.includes(`| ${name} |`)));
const lead = (name, box = " ", extra = "") => `- [${box}] **${name}** — Backend | B | posted 2026-11-01 | https://example.com/${name.replace(/\W/g, "")} | why: fits${extra}`;

test("pass: undecided lead becomes [x] with a stamp, and a second pass is a no-op", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const r = moveJob({ company: "Acme", to: "passed", noGithub: true, today: "2026-11-07" }, f.opts);
  assert.equal(r.ok, true);
  assert.match(f.read("inbox/leads.md"), /- \[x\] \*\*Acme\*\*.*\| ✗ skipped 2026-11-07$/m);
  const again = moveJob({ company: "Acme", to: "passed", noGithub: true }, f.opts);
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
  assert.equal(readJournal(f.root).length, 1, "a no-op writes no journal entry");
  f.done();
});

test("pass: a drafted tracker row is closed as skipped in the same move", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Acme", "drafted 2026-11-01")] });
  const r = moveJob({ company: "Acme", to: "passed", noGithub: true, today: "2026-11-07" }, f.opts);
  assert.equal(r.ok, true);
  assert.match(f.read("applications/tracker.md"), /\| skipped 2026-11-07 \| none \|/);
  f.done();
});

test("pass: a sent row for the company (another posting) is left untouched and named in the notes", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Acme", "sent 2026-11-01", "2026-11-08")] });
  const trackerBefore = f.read("applications/tracker.md");
  const r = moveJob({ company: "Acme", to: "passed", noGithub: true }, f.opts);
  assert.equal(r.ok, true);
  assert.match(r.summary, /left the "sent" tracker row/);
  assert.equal(f.read("applications/tracker.md"), trackerBefore);
  assert.match(f.read("inbox/leads.md"), /- \[x\] \*\*Acme\*\*/);
  f.done();
});

test("pass: an explicit hash for a sent row is refused, because that application went out", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Acme", "sent 2026-11-01", "2026-11-08")] });
  const hash = previewHash(f.read("applications/tracker.md"), "Acme");
  const r = moveJob({ company: "Acme", to: "passed", noGithub: true, trackerHash: hash }, f.opts);
  assert.equal(r.code, "INVALID_TRANSITION");
  f.done();
});

test("applied: a drafted row becomes sent with a +7d follow-up and the lead becomes [d]", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Acme", "drafted 2026-11-01")] });
  const r = moveJob({ company: "Acme", to: "applied", noGithub: true, today: "2026-11-07" }, f.opts);
  assert.equal(r.ok, true);
  assert.match(f.read("inbox/leads.md"), /- \[d\] \*\*Acme\*\*.*\| ✓ processed 2026-11-07$/m);
  assert.match(f.read("applications/tracker.md"), /\| sent 2026-11-07 \| 2026-11-14 \|/);
  f.done();
});

test("applied: a company with no tracker row gets one created from the card info", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const r = moveJob({ company: "Acme", to: "applied", noGithub: true, today: "2026-11-07", info: { role: "Backend | Intern", grade: "B", slug: "acme" } }, f.opts);
  assert.equal(r.ok, true);
  const t = f.read("applications/tracker.md");
  assert.match(t, /\| 2026-11-07 \| Acme \| Backend \/ Intern \| B \|/);
  assert.match(t, /\| sent 2026-11-07 \| 2026-11-14 \|/);
  assert.ok(t.trimEnd().endsWith("|"), "the new row is inside the table");
  f.done();
});

test("applied: a passed lead cannot be applied without undoing the pass", () => {
  const f = fixture({ leads: [lead("Acme", "x")] });
  const r = moveJob({ company: "Acme", to: "applied", noGithub: true }, f.opts);
  assert.equal(r.ok, false);
  assert.equal(r.code, "INVALID_TRANSITION");
  f.done();
});

test("identity is exact: a typo fails and a substring never matches a different company", () => {
  const f = fixture({ leads: [lead("Orbit Wallets"), lead("Orbit Gold")] });
  assert.equal(moveJob({ company: "Orbit", to: "passed", noGithub: true }, f.opts).code, "NOT_FOUND");
  assert.equal(moveJob({ company: "Acmee", to: "passed", noGithub: true }, f.opts).code, "NOT_FOUND");
  f.done();
});

test("two undecided lines for one company are AMBIGUOUS until a hash picks one", () => {
  const f = fixture({ leads: [lead("Stripe", " ", " | SWE"), lead("Stripe", " ", " | Intern")] });
  const r = moveJob({ company: "Stripe", to: "passed", noGithub: true }, f.opts);
  assert.equal(r.ok, false);
  assert.equal(r.code, "AMBIGUOUS");
  assert.equal(r.candidates.length, 2);
  const picked = moveJob({ company: "Stripe", to: "passed", noGithub: true, leadHash: r.candidates[1].hash }, f.opts);
  assert.equal(picked.ok, true);
  const text = f.read("inbox/leads.md");
  assert.equal((text.match(/- \[x\]/g) || []).length, 1);
  assert.match(text, /- \[ \] \*\*Stripe\*\*.*SWE/);
  f.done();
});

test("a decided line is skipped when another line for the company is still open", () => {
  const f = fixture({ leads: [lead("Stripe", "x", " | old SWE"), lead("Stripe", " ", " | New Grad")] });
  const r = moveJob({ company: "Stripe", to: "passed", noGithub: true }, f.opts);
  assert.equal(r.ok, true);
  assert.match(f.read("inbox/leads.md"), /- \[x\] \*\*Stripe\*\*.*New Grad/);
  f.done();
});

test("tracker moves follow the table: sent to followed-up works, ghosted to followed-up does not", () => {
  const f = fixture({ tracker: [row("Acme", "sent 2026-10-20", "2026-10-27"), row("Beta", "ghosted 2026-10-20")] });
  assert.equal(moveJob({ company: "Acme", to: "followed-up", noGithub: true, today: "2026-11-07" }, f.opts).ok, true);
  assert.match(f.read("applications/tracker.md"), /\| followed-up 2026-11-07 \| 2026-11-14 \|/);
  const bad = moveJob({ company: "Beta", to: "followed-up", noGithub: true }, f.opts);
  assert.equal(bad.code, "INVALID_TRANSITION");
  f.done();
});

test("undo restores the files byte for byte and marks the entry undone", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Acme", "drafted 2026-11-01")] });
  const before = [f.read("inbox/leads.md"), f.read("applications/tracker.md")];
  const r = moveJob({ company: "Acme", to: "applied", noGithub: true }, f.opts);
  assert.notDeepEqual([f.read("inbox/leads.md"), f.read("applications/tracker.md")], before);
  const u = undoMove(r.id, f.opts);
  assert.equal(u.ok, true);
  assert.deepEqual([f.read("inbox/leads.md"), f.read("applications/tracker.md")], before);
  assert.equal(readJournal(f.root)[0].undone, true);
  assert.equal(undoMove(r.id, f.opts).noop, true);
  f.done();
});

test("undo of a created tracker row removes exactly that row", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Other", "sent 2026-10-01")] });
  const before = f.read("applications/tracker.md");
  const r = moveJob({ company: "Acme", to: "applied", noGithub: true, info: { role: "Backend" } }, f.opts);
  assert.equal(undoMove(r.id, f.opts).ok, true);
  assert.equal(f.read("applications/tracker.md"), before);
  f.done();
});

test("undo refuses with CONFLICT when a line was edited since, and changes nothing", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const r = moveJob({ company: "Acme", to: "passed", noGithub: true }, f.opts);
  const edited = f.read("inbox/leads.md").replace("why: fits", "why: fits well");
  writeFileSync(join(f.root, "inbox", "leads.md"), edited);
  const u = undoMove(r.id, f.opts);
  assert.equal(u.ok, false);
  assert.equal(u.code, "CONFLICT");
  assert.equal(f.read("inbox/leads.md"), edited);
  f.done();
});

test("an unreadable file is an IO result, not a throw, and nothing is written", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const before = f.read("inbox/leads.md");
  rmSync(join(f.root, "applications", "tracker.md"));
  mkdirSync(join(f.root, "applications", "tracker.md"));
  const r = moveJob({ company: "Acme", to: "applied", noGithub: true }, f.opts);
  assert.equal(r.ok, false);
  assert.equal(r.code, "IO");
  assert.equal(f.read("inbox/leads.md"), before);
  f.done();
});

test("commit is all or nothing: a bad second edit rolls the first file back", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Acme", "drafted 2026-11-01")] });
  const before = [f.read("inbox/leads.md"), f.read("applications/tracker.md")];
  const leadLine = before[0].split("\n").find((l) => l.startsWith("- [ ]"));
  const edits = [
    { file: "inbox/leads.md", kind: "replace", index: before[0].split("\n").indexOf(leadLine), before: leadLine, after: leadLine.replace("[ ]", "[d]") },
    { file: "applications/tracker.md", kind: "replace", index: 3, before: "NOT THE REAL LINE", after: "x" },
  ];
  assert.throws(() => commitEdits(f.root, edits), /conflict/);
  assert.deepEqual([f.read("inbox/leads.md"), f.read("applications/tracker.md")], before);
  f.done();
});

test("previewMove reports the changes and writes nothing", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Acme", "drafted 2026-11-01")] });
  const before = [f.read("inbox/leads.md"), f.read("applications/tracker.md")];
  const p = previewMove({ company: "Acme", to: "applied", today: "2026-11-07" }, f.opts);
  assert.equal(p.ok, true);
  assert.equal(p.changes.length, 2);
  assert.deepEqual([f.read("inbox/leads.md"), f.read("applications/tracker.md")], before);
  assert.equal(readJournal(f.root).length, 0);
  f.done();
});

test("signals: pass marks [x] in signals.md and leaves leads.md alone", () => {
  const f = fixture({ leads: [lead("Acme")] });
  writeFileSync(join(f.root, "inbox", "signals.md"), "# Signals\n- [ ] **Acme** — B | Tue | Inc42: https://x.example | why: raised\n");
  const r = moveJob({ company: "Acme", to: "passed", source: "signals", noGithub: true, today: "2026-11-07" }, f.opts);
  assert.equal(r.ok, true);
  assert.match(f.read("inbox/signals.md"), /- \[x\] \*\*Acme\*\*/);
  assert.match(f.read("inbox/leads.md"), /- \[ \] \*\*Acme\*\*/);
  f.done();
});

test("the lock is exclusive: a held lock returns LOCKED instead of racing", () => {
  const f = fixture();
  mkdirSync(join(f.root, ".cache", "jobops.lock"), { recursive: true });
  writeFileSync(join(f.root, ".cache", "jobops.lock", "owner"), `1 ${Date.now()}`);
  const r = withLock(f.root, () => ({ ok: true }), { waitMs: 120 });
  assert.equal(r.code, "LOCKED");
  assert.equal(readdirSync(join(f.root, ".cache")).includes("jobops.lock"), true, "the other holder's lock is left alone");
  f.done();
});

test("a stale lock (older than 30s) is reclaimed", () => {
  const f = fixture();
  mkdirSync(join(f.root, ".cache", "jobops.lock"), { recursive: true });
  writeFileSync(join(f.root, ".cache", "jobops.lock", "owner"), `1 ${Date.now() - 60_000}`);
  assert.equal(withLock(f.root, () => ({ ok: true })).ok, true);
  f.done();
});

test("a tracker with no trailing newline still gets a new row on its own line", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Other", "sent 2026-10-01")] });
  const p = join(f.root, "applications", "tracker.md");
  writeFileSync(p, readFileSync(p, "utf8").replace(/\n+$/, ""));   // the real file had no final newline
  const r = moveJob({ company: "Acme", to: "applied", noGithub: true, info: { role: "Backend" } }, f.opts);
  assert.equal(r.ok, true);
  const rows = f.read("applications/tracker.md").split("\n").filter((l) => l.startsWith("| 2026"));
  assert.equal(rows.length, 2, "two separate rows, not one merged line");
  assert.ok(rows.every((l) => l.split("|").length === 12));
  f.done();
});

test("a stale card pressing the same move twice is a no-op, not an error", () => {
  const f = fixture({ leads: [lead("Acme"), lead("Beta")] });
  const hash = lineHash(f.read("inbox/leads.md").split("\n").find((l) => l.includes("**Acme**")));
  assert.equal(moveJob({ company: "Acme", to: "passed", noGithub: true, leadHash: hash }, f.opts).ok, true);
  const again = moveJob({ company: "Acme", to: "passed", noGithub: true, leadHash: hash }, f.opts);
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
  f.done();
});

test("the hash survives the move but changes when anything else on the line is edited", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const line = f.read("inbox/leads.md").split("\n").find((l) => l.includes("**Acme**"));
  const before = lineHash(line);
  moveJob({ company: "Acme", to: "passed", noGithub: true }, f.opts);
  const moved = f.read("inbox/leads.md").split("\n").find((l) => l.includes("**Acme**"));
  assert.equal(lineHash(moved), before);
  assert.notEqual(lineHash(moved.replace("why: fits", "why: other")), before);
  f.done();
});

test("sent -> sent with followUp none clears only the follow-up cell and keeps the sent date", () => {
  const f = fixture({ tracker: [row("Acme", "sent 2026-11-05", "2026-11-12")] });
  const r = moveJob({ company: "Acme", to: "sent", followUp: "none", noGithub: true, today: "2026-11-21" }, f.opts);
  assert.equal(r.ok, true);
  assert.equal(r.noop, false);
  assert.match(f.read("applications/tracker.md"), /\| sent 2026-11-05 \| none \|/);
  const again = moveJob({ company: "Acme", to: "sent", followUp: "none", noGithub: true }, f.opts);
  assert.equal(again.noop, true, "a repeat is a no-op");
  f.done();
});
