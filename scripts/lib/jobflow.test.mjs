/**
 * "Work it" end to end: the engine move plus the hand-off to Claude, and Undo taking both back.
 * Run: node --test scripts/lib/jobflow.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { workIt, undoWork } from "./jobflow.mjs";
import { session, dispatch, queueIntent, cancelWork, BEAT_STALE_MS } from "./bridge.mjs";
import { moveJob, readJournal, getEntry } from "./transitions.mjs";
import { fixture, lead, row } from "./tx-fixture.mjs";

const live = (f, ageMs = 1000) => { mkdirSync(join(f.root, "control"), { recursive: true }); writeFileSync(join(f.root, "control", "session.json"), JSON.stringify({ pid: 1, started: new Date().toISOString(), beat: new Date(Date.now() - ageMs).toISOString() })); };
const queue = (f) => JSON.parse(readFileSync(join(f.root, "control", "queue.json"), "utf8"));
const intents = (f) => JSON.parse(readFileSync(join(f.root, "inbox", "intents.json"), "utf8")).intents;
const input = { company: "Acme", cardId: "lead-abc", title: "Acme: Backend", info: { role: "Backend", grade: "B" } };

test("a fresh heartbeat is live, a stale or missing one is not", () => {
  const f = fixture();
  assert.equal(session(f.root).live, false);
  live(f, 1000);
  assert.equal(session(f.root).live, true);
  live(f, BEAT_STALE_MS + 5000);
  const s = session(f.root);
  assert.equal(s.live, false);
  assert.equal(s.stale, true);
  f.done();
});

test("dispatch refuses when nothing is listening and queues when something is", () => {
  const f = fixture();
  assert.equal(dispatch(f.root, { cmd: "work", args: "Acme" }).ok, false);
  live(f);
  const d = dispatch(f.root, { cmd: "work", args: "Acme", label: "Work it: Acme", cardId: "c1" });
  assert.equal(d.ok, true);
  const c = queue(f).commands.find((x) => x.id === d.id);
  assert.deepEqual([c.cmd, c.args, c.status, c.origin, c.cardId], ["work", "Acme", "pending", "board", "c1"]);
  f.done();
});

test("work it with a live session: moved to Drafts and dispatched, not queued as an intent", () => {
  const f = fixture({ leads: [lead("Acme")] });
  live(f);
  const r = workIt(input, { root: f.root });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.dispatched, true);
  assert.match(f.read("inbox/leads.md"), /- \[d\] \*\*Acme\*\*/);
  assert.match(f.read("applications/tracker.md"), /drafted/);
  assert.equal(queue(f).commands.length, 1);
  assert.throws(() => intents(f), "no intents file when a session took it");
  assert.equal(getEntry(r.id, f.opts).meta.work.via, "session");
  f.done();
});

test("work it with no session: moved to Drafts and queued as an unhandled intent", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const r = workIt(input, { root: f.root });
  assert.equal(r.ok, true);
  assert.equal(r.dispatched, false);
  assert.equal(r.queued.via, "intent");
  const i = intents(f);
  assert.deepEqual([i.length, i[0].company, i[0].handled, i[0].id], [1, "Acme", false, "lead-abc"]);
  f.done();
});

test("work it twice queues nothing the second time", () => {
  const f = fixture({ leads: [lead("Acme")] });
  workIt(input, { root: f.root });
  const again = workIt(input, { root: f.root });
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
  assert.equal(intents(f).length, 1);
  assert.equal(readJournal(f.root).length, 1);
  f.done();
});

test("a refused move queues nothing", () => {
  const f = fixture({ leads: [lead("Acme", "x")] });
  const r = workIt(input, { root: f.root });
  assert.equal(r.ok, false);
  assert.throws(() => intents(f));
  f.done();
});

test("undo withdraws a pending intent and a pending command", () => {
  const a = fixture({ leads: [lead("Acme")] });
  const ra = workIt(input, { root: a.root });
  assert.equal(undoWork(ra.id, { root: a.root }).ok, true);
  assert.equal(intents(a).length, 0);
  assert.doesNotMatch(a.read("inbox/leads.md"), /\[d\]/);

  const b = fixture({ leads: [lead("Acme")] });
  live(b);
  const rb = workIt(input, { root: b.root });
  assert.equal(undoWork(rb.id, { root: b.root }).ok, true);
  assert.equal(queue(b).commands[0].status, "cancelled");
  a.done(); b.done();
});

test("undo cannot withdraw work the session already started, and says so", () => {
  const f = fixture({ leads: [lead("Acme")] });
  live(f);
  const r = workIt(input, { root: f.root });
  const q = queue(f); q.commands[0].status = "running";
  writeFileSync(join(f.root, "control", "queue.json"), JSON.stringify(q));
  const u = undoWork(r.id, { root: f.root });
  assert.equal(u.ok, true, "the files still go back");
  assert.match(u.warnings.join(" "), /already started/);
  assert.equal(queue(f).commands[0].status, "running", "a running command is never altered");
  f.done();
});

test("undo of an intent a session has already handled leaves it and warns", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const r = workIt(input, { root: f.root });
  const store = JSON.parse(f.read("inbox/intents.json")); store.intents[0].handled = true;
  f.write("inbox/intents.json", JSON.stringify(store));
  const u = undoWork(r.id, { root: f.root });
  assert.match(u.warnings.join(" "), /already picked it up/);
  assert.equal(intents(f).length, 1);
  f.done();
});

test("cancelWork with no reference is a harmless no-op", () => {
  const f = fixture();
  assert.equal(cancelWork(f.root, null).cancelled, false);
  assert.equal(cancelWork(f.root, { via: "session", id: "missing" }).cancelled, false);
  f.done();
});

test("queueIntent keeps one intent per card id", () => {
  const f = fixture();
  queueIntent(f.root, { id: "x", company: "A" });
  queueIntent(f.root, { id: "x", company: "A", title: "again" });
  assert.equal(intents(f).length, 1);
  assert.equal(intents(f)[0].title, "again");
  f.done();
});

test("work it, undo, work it again queues a fresh request", () => {
  const f = fixture({ leads: [lead("Acme")] });
  const r1 = workIt(input, { root: f.root });
  undoWork(r1.id, { root: f.root });
  const r2 = workIt(input, { root: f.root });
  assert.equal(r2.ok, true);
  assert.equal(intents(f).length, 1);
  f.done();
});

test("moves made outside the flow are unaffected by it (a plain pass writes no intent)", () => {
  const f = fixture({ leads: [lead("Acme")] });
  moveJob({ company: "Acme", to: "passed", noGithub: true }, f.opts);
  assert.throws(() => intents(f));
  f.done();
});
