/** Adding leads to inbox/leads.md: format, duplicates, validation, ordering, a file with no final newline, and Undo. */
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { addLeads, undoMove, moveJob, readJournal, lineHash } from "./transitions.mjs";
import { parseStatus } from "./state.mjs";
import { fixture, lead } from "./tx-fixture.mjs";

const L = (o = {}) => ({ name: "Acme (Backend Engineer, Pune)", role: "Pune, full-time, fresher", grade: "B", url: "https://jobs.example.com/acme/123", why: "fits the backend lane", posted: "2026-11-05", ...o });
const add = (f, leads, o = {}) => addLeads(leads, { root: f.root, today: "2026-11-07", ...o });
const lines = (f) => f.read("inbox/leads.md").split("\n");

test("a lead is written in the scouts' one-line shape, undecided, with found and posted dates", () => {
  const f = fixture({ leads: [lead("Old")] });
  const r = add(f, [L()]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.added, ["Acme (Backend Engineer, Pune)"]);
  const line = lines(f).find((l) => l.includes("Acme (Backend"));
  assert.equal(line, "- [ ] **Acme (Backend Engineer, Pune)** — Pune, full-time, fresher | B | posted 2026-11-05 | found 2026-11-07 | https://jobs.example.com/acme/123 | why: fits the backend lane | founder/HM: not published");
  f.done();
});

test("new leads go after the last lead line, in the order given, and the rest of the file is untouched", () => {
  const f = fixture({ leads: [lead("One"), lead("Two")] });
  writeFileSync(join(f.root, "inbox/leads.md"), f.read("inbox/leads.md").replace(/\n+$/, "") + "\n\n## a later section\nnot a lead\n");
  const before = f.read("inbox/leads.md");
  add(f, [L({ name: "A1", url: "https://x.example/1" }), L({ name: "A2", url: "https://x.example/2" }), L({ name: "A3", url: "https://x.example/3" })]);
  const l = lines(f);
  const names = l.filter((x) => x.startsWith("- [")).map((x) => x.match(/\*\*(.+?)\*\*/)[1]);
  assert.deepEqual(names, ["One", "Two", "A1", "A2", "A3"]);
  assert.ok(l.indexOf("## a later section") > l.findIndex((x) => x.includes("**A3**")), "the later section stays below");
  assert.equal(f.read("inbox/leads.md").replace(/- \[ \] \*\*A\d\*\*.*\n/g, ""), before);
  f.done();
});

test("a leads file with no trailing newline never gets two lines glued together", () => {
  const f = fixture({ leads: [lead("Old")] });
  writeFileSync(join(f.root, "inbox/leads.md"), f.read("inbox/leads.md").replace(/\n+$/, ""));
  add(f, [L({ name: "A1", url: "https://x.example/1" }), L({ name: "A2", url: "https://x.example/2" })]);
  const leadLines = lines(f).filter((x) => x.startsWith("- ["));
  assert.equal(leadLines.length, 3);
  assert.ok(leadLines.every((x) => (x.match(/- \[/g) || []).length === 1), "one lead per line");
  f.done();
});

test("an empty leads section still gets the line, below the heading", () => {
  const f = fixture({});
  add(f, [L()]);
  assert.equal(lines(f).filter((x) => x.startsWith("- [ ] **Acme")).length, 1);
  assert.equal(lines(f)[0], "# Leads");
  f.done();
});

test("duplicates are skipped and named: same link (even with tracking params or a trailing slash) or exactly the same name", () => {
  const f = fixture({ leads: [lead("Existing One", " ", "")] });
  const url = f.read("inbox/leads.md").match(/https:\/\/example\.com\/ExistingOne/)[0];
  const r = add(f, [
    L({ name: "Different Name", url: `${url}/?utm_source=linkedin` }),
    L({ name: "existing  one", url: "https://other.example/9" }),
    L({ name: "Fresh", url: "https://fresh.example/1" }),
    L({ name: "Fresh again", url: "https://fresh.example/1/" }),
  ]);
  assert.deepEqual(r.added, ["Fresh"]);
  assert.deepEqual(r.skipped.map((s) => s.name), ["Different Name", "existing one", "Fresh again"]);
  assert.match(r.skipped[0].reason, /link is already/);
  assert.match(r.skipped[1].reason, /exactly this name/);
  f.done();
});

test("adding the same batch twice adds nothing the second time and writes no journal entry", () => {
  const f = fixture({});
  add(f, [L()]);
  const again = add(f, [L()]);
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
  assert.equal(readJournal(f.root).length, 1);
  f.done();
});

test("bad input is refused per lead with a reason, and the good ones in the same batch still go in", () => {
  const f = fixture({});
  const r = add(f, [
    L({ name: "", url: "https://a.example/1" }), L({ name: "B", role: "", url: "https://a.example/2" }), L({ name: "C", why: "", url: "https://a.example/3" }),
    L({ name: "D", grade: "Z", url: "https://a.example/4" }), L({ name: "E", grade: "b", url: "not a url" }), L({ name: "F", posted: "2026-13-40", url: "https://a.example/6" }),
    L({ name: "Good", grade: "c", url: "https://a.example/7" }),
  ]);
  assert.deepEqual(r.added, ["Good"]);
  assert.equal(r.skipped.length, 6);
  assert.ok(r.skipped.every((s) => s.reason));
  assert.match(lines(f).find((x) => x.includes("**Good**")), /\| C \|/, "a lower-case grade is normalised");
  f.done();
});

test("pipes and line breaks inside a field cannot break the one-line format", () => {
  const f = fixture({});
  add(f, [L({ name: "P | Q Co", role: "role | with\nbreaks", why: "why | one\ntwo" })]);
  const line = lines(f).find((x) => x.includes("P / Q Co"));
  assert.ok(line);
  assert.equal(lines(f).filter((x) => x.startsWith("- [ ] **P")).length, 1);
  assert.ok(!/\n/.test(line));
  f.done();
});

test("nothing valid, or nothing at all, is refused or a no-op, never a write", () => {
  const f = fixture({});
  const before = f.read("inbox/leads.md");
  assert.equal(addLeads([], { root: f.root }).code, "BAD_REQUEST");
  assert.equal(addLeads(null, { root: f.root }).code, "BAD_REQUEST");
  assert.equal(add(f, [L({ name: "" })]).noop, true);
  assert.equal(f.read("inbox/leads.md"), before);
  f.done();
});

test("Undo removes exactly the added lines and restores the file byte for byte", () => {
  const f = fixture({ leads: [lead("Old")] });
  const before = f.read("inbox/leads.md");
  const r = add(f, [L({ name: "A1", url: "https://x.example/1" }), L({ name: "A2", url: "https://x.example/2" })]);
  assert.notEqual(f.read("inbox/leads.md"), before);
  assert.equal(undoMove(r.id, f.opts).ok, true);
  assert.equal(f.read("inbox/leads.md"), before);
  f.done();
});

test("an added lead can then be worked and passed like any other, and undone back to its line", () => {
  const f = fixture({});
  const a = add(f, [L({ name: "Acme" })]);
  const worked = moveJob({ company: "Acme", to: "drafted", noGithub: true, info: { role: "Backend", grade: "B" } }, f.opts);
  assert.equal(worked.ok, true, worked.message);
  assert.match(lines(f).find((x) => x.includes("**Acme**")), /^- \[d\] /);
  assert.equal(undoMove(worked.id, f.opts).ok, true);
  assert.match(lines(f).find((x) => x.includes("**Acme**")), /^- \[ \] /);
  assert.equal(undoMove(a.id, f.opts).ok, true);
  assert.ok(!lines(f).some((x) => x.includes("**Acme**")));
  f.done();
});

test("the added line is understood by the same parsers the board uses", () => {
  const f = fixture({ leads: [lead("Old")] });
  add(f, [L({ closes: "2026-12-01", contact: "Jane Doe, https://x.com/jane" })]);
  const l = lines(f).find((x) => x.includes("**Acme"));
  const m = l.match(/^(\s*)- \[(.)\] \*\*(.+?)\*\*\s*(.*)$/);
  assert.ok(m);
  assert.match(m[4], /\|\s*\**B\**\s*\|/, "grade column");
  assert.match(m[4], /posted 2026-11-05/); assert.match(m[4], /found 2026-11-07/); assert.match(m[4], /closes 2026-12-01/);
  assert.match(m[4], /why: fits the backend lane/);
  assert.equal(lineHash(l), lineHash(l.replace("- [ ]", "- [d]")), "the hash survives a later state change");
  assert.ok(parseStatus("drafted").status);
  f.done();
});

test("two adds in a row both land, with unique lines and a journal entry each", () => {
  const f = fixture({});
  add(f, [L({ name: "A1", url: "https://x.example/1" })]);
  add(f, [L({ name: "A2", url: "https://x.example/2" })]);
  assert.equal(lines(f).filter((x) => x.startsWith("- [ ]")).length, 2);
  assert.equal(readJournal(f.root).length, 2);
  f.done();
});
