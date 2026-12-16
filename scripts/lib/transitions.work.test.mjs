/**
 * "Work it", Pass and Proceed as the engine sees them. A lead is worked into Drafts (lead [d] + a drafted tracker
 * row), and from Drafts it can be passed or sent. Run: node --test scripts/lib/transitions.work.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { moveJob, undoMove, readJournal, lineHash, annotateJournal, getEntry } from "./transitions.mjs";
import { fixture, lead, row } from "./tx-fixture.mjs";

const work = (f, over = {}) => moveJob({ company: "Acme", to: "drafted", noGithub: true, today: "2026-11-07", info: { role: "Backend", grade: "B", slug: "acme" }, ...over }, f.opts);

test("work it: the lead becomes [d] and a drafted tracker row is created", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const r = work(f);
  assert.equal(r.ok, true);
  assert.match(f.read("inbox/leads.md"), /- \[d\] \*\*Acme\*\*.*\| ✓ processed 2026-11-07$/m);
  assert.match(f.read("applications/tracker.md"), /\| Acme \| Backend \| B \|.*\| drafted 2026-11-07 \| none \|/);
  f.done();
});

test("work it twice is a no-op and writes one journal entry", () => {
  const f = fixture({ leads: [lead("Acme")] });
  work(f);
  const again = work(f);
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
  assert.equal(readJournal(f.root).length, 1);
  f.done();
});

test("work it, then pass from Drafts: lead [x] and the draft row becomes skipped", () => {
  const f = fixture({ leads: [lead("Acme")] });
  work(f);
  const r = moveJob({ company: "Acme", to: "passed", noGithub: true, today: "2026-11-08" }, f.opts);
  assert.equal(r.ok, true, r.message);
  assert.match(f.read("inbox/leads.md"), /- \[x\] \*\*Acme\*\*.*\| ✗ skipped 2026-11-08$/m);
  assert.match(f.read("applications/tracker.md"), /\| skipped 2026-11-08 \| none \|/);
  f.done();
});

test("work it, then mark sent: lead stays [d], the row becomes sent with a follow-up", () => {
  const f = fixture({ leads: [lead("Acme")] });
  work(f);
  const r = moveJob({ company: "Acme", to: "applied", noGithub: true, today: "2026-11-09" }, f.opts);
  assert.equal(r.ok, true, r.message);
  assert.match(f.read("inbox/leads.md"), /- \[d\] \*\*Acme\*\*/);
  assert.match(f.read("applications/tracker.md"), /\| sent 2026-11-09 \| 2026-11-16 \|/);
  f.done();
});

test("an applied job cannot be passed any more", () => {
  const f = fixture({ leads: [lead("Acme")] });
  work(f);
  moveJob({ company: "Acme", to: "applied", noGithub: true }, f.opts);
  const r = moveJob({ company: "Acme", to: "passed", noGithub: true }, f.opts);
  assert.equal(r.ok, false);
  assert.equal(r.code, "INVALID_TRANSITION");
  f.done();
});

test("a worked lead whose draft is gone ([d], no tracker row) cannot be passed", () => {
  const f = fixture({ leads: [lead("Acme", "d")] });
  assert.equal(moveJob({ company: "Acme", to: "passed", noGithub: true }, f.opts).code, "INVALID_TRANSITION");
  f.done();
});

test("a passed lead cannot be worked until the pass is undone", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const p = moveJob({ company: "Acme", to: "passed", noGithub: true }, f.opts);
  assert.equal(work(f).code, "INVALID_TRANSITION");
  assert.equal(undoMove(p.id, f.opts).ok, true);
  assert.equal(work(f).ok, true);
  f.done();
});

test("work it needs the card's info to create a row, and fails cleanly for an unknown company", () => {
  const f = fixture({ leads: [lead("Acme")] });
  assert.equal(moveJob({ company: "Ghost Co", to: "drafted", noGithub: true }, f.opts).code, "NOT_FOUND");
  f.done();
});

test("hold goes back to drafted, sent never does", () => {
  const f = fixture({ leads: [lead("Acme", "d")], tracker: [row("Acme", "hold 2026-11-01")] });
  assert.equal(moveJob({ company: "Acme", to: "drafted", noGithub: true }, f.opts).ok, true);
  const g = fixture({ leads: [lead("Beta", "d")], tracker: [row("Beta", "sent 2026-11-01", "2026-11-08")] });
  const r = moveJob({ company: "Beta", to: "drafted", noGithub: true, info: { role: "Other" } }, g.opts);
  // Beta already has a sent row for another posting: a new drafted row is created and the sent one is untouched.
  assert.equal(r.ok, true);
  assert.equal((g.read("applications/tracker.md").match(/\| Beta \|/g) || []).length, 2);
  assert.match(g.read("applications/tracker.md"), /\| Beta \| Backend \| B \| email \| backend \| 80 \| sent 2026-11-01 \| 2026-11-08 \|/);
  f.done(); g.done();
});

test("two postings at one company: working one leaves the other undecided and the sent row alone", () => {
  const f = fixture({
    leads: [lead("Amazon", " ", " | SDE I Intern"), lead("Amazon", " ", " | SDE I FTC")],
    tracker: [row("Amazon", "sent 2026-10-01", "2026-10-08", "Old role")],
  });
  const intern = f.read("inbox/leads.md").split("\n").find((l) => l.includes("SDE I Intern"));
  const r = moveJob({ company: "Amazon", to: "drafted", noGithub: true, leadHash: lineHash(intern), info: { role: "SDE I Intern" } }, f.opts);
  assert.equal(r.ok, true, r.message);
  const leads = f.read("inbox/leads.md");
  assert.match(leads, /- \[d\] \*\*Amazon\*\*.*SDE I Intern/);
  assert.match(leads, /- \[ \] \*\*Amazon\*\*.*SDE I FTC/);
  const t = f.read("applications/tracker.md");
  assert.match(t, /sent 2026-10-01/);
  assert.match(t, new RegExp(`drafted ${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`));
  f.done();
});

test("mark sent for one Amazon posting does not touch the other's sent row (hash pins the draft)", () => {
  const f = fixture({
    leads: [lead("Amazon", "d", " | SDE I Intern"), lead("Amazon", " ", " | SDE I FTC")],
    tracker: [row("Amazon", "sent 2026-10-01", "2026-10-08", "Old role"), row("Amazon", "drafted 2026-11-05", "none", "SDE I Intern")],
  });
  const draft = f.read("applications/tracker.md").split("\n").find((l) => l.includes("SDE I Intern"));
  const lead1 = f.read("inbox/leads.md").split("\n").find((l) => l.includes("SDE I Intern"));
  const r = moveJob({ company: "Amazon", to: "applied", noGithub: true, today: "2026-11-07", trackerHash: lineHash(draft), leadHash: lineHash(lead1) }, f.opts);
  assert.equal(r.ok, true, r.message);
  const t = f.read("applications/tracker.md");
  assert.match(t, /Old role \| .* \| sent 2026-10-01 \| 2026-10-08/);
  assert.match(t, /SDE I Intern \| .* \| sent 2026-11-07 \| 2026-11-14/);
  f.done();
});

test("without a hash, mark sent picks the one draft over a sent row for another posting", () => {
  const f = fixture({
    leads: [lead("Amazon", "d")],
    tracker: [row("Amazon", "sent 2026-10-01", "2026-10-08", "Old role"), row("Amazon", "drafted 2026-11-05", "none", "New role")],
  });
  const r = moveJob({ company: "Amazon", to: "applied", noGithub: true, today: "2026-11-07" }, f.opts);
  assert.equal(r.ok, true, r.message);
  assert.match(f.read("applications/tracker.md"), /New role \| .* \| sent 2026-11-07/);
  f.done();
});

test("two drafts at one company need a hash; with one it works", () => {
  const f = fixture({
    leads: [lead("Amazon", "d")],
    tracker: [row("Amazon", "drafted 2026-11-05", "none", "A"), row("Amazon", "drafted 2026-11-05", "none", "B")],
  });
  const r = moveJob({ company: "Amazon", to: "applied", noGithub: true }, f.opts);
  assert.equal(r.code, "AMBIGUOUS");
  assert.equal(r.candidates.length, 2);
  const ok = moveJob({ company: "Amazon", to: "applied", noGithub: true, trackerHash: r.candidates[1].hash }, f.opts);
  assert.equal(ok.ok, true);
  f.done();
});

test("undo of Work it removes the created row and reopens the lead, byte for byte", () => {
  const f = fixture({ leads: [lead("Acme")], tracker: [row("Other", "sent 2026-10-01")] });
  const before = [f.read("inbox/leads.md"), f.read("applications/tracker.md")];
  const r = work(f);
  assert.equal(undoMove(r.id, f.opts).ok, true);
  assert.deepEqual([f.read("inbox/leads.md"), f.read("applications/tracker.md")], before);
  f.done();
});

test("a journal entry carries meta, and annotateJournal adds to it without touching the changes", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const r = work(f, { meta: { from: "board" } });
  assert.equal(getEntry(r.id, f.opts).meta.from, "board");
  assert.equal(annotateJournal(r.id, { work: { via: "intent", id: "x" } }, f.opts).ok, true);
  const e = getEntry(r.id, f.opts);
  assert.deepEqual(e.meta, { from: "board", work: { via: "intent", id: "x" } });
  assert.equal(e.changes.length, 2);
  assert.equal(annotateJournal("nope", {}, f.opts).code, "NOT_FOUND");
  f.done();
});

test("the same lead worked from a stale card (after the lead moved) is a no-op", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const hash = lineHash(f.read("inbox/leads.md").split("\n").find((l) => l.includes("**Acme**")));
  assert.equal(work(f, { leadHash: hash }).ok, true);
  const again = work(f, { leadHash: hash });
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
  f.done();
});
