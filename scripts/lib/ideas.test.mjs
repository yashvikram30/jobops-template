/** The idea planner: validation, status moves, soft delete, ordering, and safety against bad files and concurrent writers. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addIdea, addQuickIdea, parseQuickAdd, updateIdea, moveIdea, dropIdea, purgeIdea, listIdeas, ideaCounts, sortIdeas, LIMITS, STATUSES } from "./ideas.mjs";

const root = () => { const r = mkdtempSync(join(tmpdir(), "jobops-ideas-")); mkdirSync(join(r, "inbox"), { recursive: true }); return r; };
const T = (s) => new Date(`2026-11-07T${s}Z`);

test("add: a title is enough, and the defaults are an idea with no tags or due date", () => {
  const r = root();
  const a = addIdea(r, { title: "  Ask about a return offer  " }, T("10:00:00"));
  assert.equal(a.ok, true);
  assert.deepEqual([a.idea.title, a.idea.status, a.idea.notes, a.idea.tags, a.idea.due, a.idea.company], ["Ask about a return offer", "idea", "", [], null, ""]);
  assert.match(a.idea.id, /^[a-f0-9]{8}$/);
  assert.equal(listIdeas(r).length, 1);
  rmSync(r, { recursive: true });
});

test("add: every field is validated and a refusal writes nothing", () => {
  const r = root();
  const bad = [
    [{}, /title/], [{ title: "   " }, /title/], [{ title: "x".repeat(LIMITS.title + 1) }, /limit/],
    [{ title: "a", notes: "x".repeat(LIMITS.notes + 1) }, /limit/], [{ title: "a", status: "nope" }, /status/],
    [{ title: "a", due: "2026-02-30" }, /real date/], [{ title: "a", due: "11/07/2026" }, /YYYY-MM-DD/], [{ title: "a", due: "tomorrow" }, /YYYY-MM-DD/],
    [{ title: "a", tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }, /at most/], [{ title: "a", tags: ["x".repeat(31)] }, /longer than/],
    [{ title: "a", company: "c".repeat(121) }, /longer than/],
  ];
  for (const [f, re] of bad) { const x = addIdea(r, f); assert.equal(x.ok, false); assert.equal(x.code, "BAD_REQUEST"); assert.match(x.message, re); }
  assert.equal(listIdeas(r).length, 0);
  rmSync(r, { recursive: true });
});

test("tags are lowercased, de-duplicated, hyphenated and accept a comma list", () => {
  const r = root();
  const a = addIdea(r, { title: "t", tags: "#yourcollege, Placement Cell, yourcollege,  " });
  assert.deepEqual(a.idea.tags, ["yourcollege", "placement-cell"]);
  assert.deepEqual(updateIdea(r, a.idea.id, { tags: ["A", "a", "b"] }).idea.tags, ["a", "b"]);
  rmSync(r, { recursive: true });
});

test("due dates: a real date is kept, an empty one clears it", () => {
  const r = root();
  const a = addIdea(r, { title: "t", due: "2026-12-25" });
  assert.equal(a.idea.due, "2026-12-25");
  assert.equal(updateIdea(r, a.idea.id, { due: "" }).idea.due, null);
  assert.equal(updateIdea(r, a.idea.id, { due: "2028-02-29" }).idea.due, "2028-02-29", "a leap day is real");
  assert.equal(updateIdea(r, a.idea.id, { due: "2027-02-29" }).ok, false, "a non-leap 29 February is not");
  rmSync(r, { recursive: true });
});

test("update: changes bump `updated`, an identical patch is a no-op that leaves it alone", () => {
  const r = root();
  const a = addIdea(r, { title: "t", notes: "n" }, T("09:00:00"));
  const same = updateIdea(r, a.idea.id, { title: "t", notes: "n" }, T("10:00:00"));
  assert.equal(same.noop, true);
  assert.equal(same.idea.updated, a.idea.updated);
  const ch = updateIdea(r, a.idea.id, { notes: "n2" }, T("11:00:00"));
  assert.equal(ch.noop, false);
  assert.equal(ch.idea.updated, "2026-11-07T11:00:00.000Z");
  assert.equal(ch.idea.created, "2026-11-07T09:00:00.000Z");
  rmSync(r, { recursive: true });
});

test("update: an unknown id is NOT_FOUND and a bad field changes nothing", () => {
  const r = root();
  const a = addIdea(r, { title: "keep" });
  assert.equal(updateIdea(r, "deadbeef", { title: "x" }).code, "NOT_FOUND");
  const before = readFileSync(join(r, "inbox/ideas.json"), "utf8");
  assert.equal(updateIdea(r, a.idea.id, { title: "ok", due: "bad" }).ok, false);
  assert.equal(readFileSync(join(r, "inbox/ideas.json"), "utf8"), before, "a rejected patch is all-or-nothing");
  rmSync(r, { recursive: true });
});

test("status moves go through every status, and the order is doing, planned, idea, done", () => {
  const r = root();
  const ids = STATUSES.filter((s) => s !== "dropped").map((s) => { const a = addIdea(r, { title: s }); moveIdea(r, a.idea.id, s); return a.idea.id; });
  assert.deepEqual(listIdeas(r).map((i) => i.status), ["doing", "planned", "idea", "done"]);
  assert.equal(moveIdea(r, ids[0], "nonsense").ok, false);
  rmSync(r, { recursive: true });
});

test("inside a status: due soonest first, undated last, then most recently touched", () => {
  const items = [
    { status: "idea", due: null, updated: "2026-11-01" }, { status: "idea", due: "2026-12-01", updated: "2026-10-01" },
    { status: "idea", due: "2026-11-15", updated: "2026-10-02" }, { status: "idea", due: null, updated: "2026-11-05" },
  ];
  assert.deepEqual(items.sort(sortIdeas).map((i) => [i.due, i.updated]), [["2026-11-15", "2026-10-02"], ["2026-12-01", "2026-10-01"], [null, "2026-11-05"], [null, "2026-11-01"]]);
});

test("drop hides an idea, restoring brings it back with its notes, and only a dropped idea can be purged", () => {
  const r = root();
  const a = addIdea(r, { title: "t", notes: "important notes" });
  assert.equal(purgeIdea(r, a.idea.id).code, "INVALID_TRANSITION", "a live idea cannot be destroyed in one step");
  assert.equal(dropIdea(r, a.idea.id).ok, true);
  assert.equal(listIdeas(r).length, 0);
  assert.equal(listIdeas(r, { includeDropped: true }).length, 1);
  assert.equal(moveIdea(r, a.idea.id, "idea").ok, true);
  assert.equal(listIdeas(r)[0].notes, "important notes");
  dropIdea(r, a.idea.id);
  assert.equal(purgeIdea(r, a.idea.id).ok, true);
  assert.equal(listIdeas(r, { includeDropped: true }).length, 0);
  assert.equal(purgeIdea(r, a.idea.id).code, "NOT_FOUND");
  rmSync(r, { recursive: true });
});

test("a missing, empty or corrupt file reads as no ideas and the next add repairs it", () => {
  const r = root();
  assert.deepEqual(listIdeas(r), []);
  writeFileSync(join(r, "inbox/ideas.json"), "{not json");
  assert.deepEqual(listIdeas(r), []);
  writeFileSync(join(r, "inbox/ideas.json"), JSON.stringify({ ideas: [{ nope: 1 }, { id: "a", title: "kept", status: "idea", notes: "", tags: [], due: null, company: "", created: "x", updated: "x" }] }));
  assert.deepEqual(listIdeas(r).map((i) => i.title), ["kept"], "malformed rows are ignored, good rows survive");
  assert.equal(addIdea(r, { title: "new" }).ok, true);
  assert.equal(listIdeas(r).length, 2);
  rmSync(r, { recursive: true });
});

test("many quick writes all land: no lost update", () => {
  const r = root();
  for (let i = 0; i < 60; i++) assert.equal(addIdea(r, { title: `idea ${i}` }).ok, true);
  assert.equal(listIdeas(r).length, 60);
  assert.equal(new Set(listIdeas(r).map((i) => i.id)).size, 60, "ids are unique");
  rmSync(r, { recursive: true });
});

test("the file never contains a half-written state: it always parses", () => {
  const r = root();
  for (let i = 0; i < 40; i++) { addIdea(r, { title: `t${i}`, notes: "x".repeat(i * 50) }); JSON.parse(readFileSync(join(r, "inbox/ideas.json"), "utf8")); }
  rmSync(r, { recursive: true });
});

test("a held lock stops a write instead of racing it", () => {
  const r = root();
  mkdirSync(join(r, ".cache", "jobops.lock"), { recursive: true });
  writeFileSync(join(r, ".cache", "jobops.lock", "owner"), `1 ${Date.now()}`);
  const x = addIdea(r, { title: "blocked" });
  assert.equal(x.ok, false);
  assert.equal(x.code, "LOCKED");
  rmSync(r, { recursive: true });
});

test("notes keep their line breaks and lose trailing space; CRLF is normalised", () => {
  const r = root();
  const a = addIdea(r, { title: "t", notes: "line one\r\nline two  \n\n" });
  assert.equal(a.idea.notes, "line one\nline two");
  rmSync(r, { recursive: true });
});

test("counts: open ideas exclude done and dropped, overdue needs a due date before today", () => {
  const r = root();
  addIdea(r, { title: "a", due: "2026-11-01" });
  const b = addIdea(r, { title: "b" }); moveIdea(r, b.idea.id, "doing");
  const c = addIdea(r, { title: "c", due: "2026-11-01" }); moveIdea(r, c.idea.id, "done");
  const d = addIdea(r, { title: "d" }); dropIdea(r, d.idea.id);
  addIdea(r, { title: "e", due: "2026-11-07" });
  assert.deepEqual(ideaCounts(r, "2026-11-07"), { open: 3, doing: 1, overdue: 1 });
  rmSync(r, { recursive: true });
});

test("the idea cap stops runaway adds", () => {
  const r = root();
  const many = Array.from({ length: LIMITS.ideas }, (_, i) => ({ id: `i${i}`, title: `t${i}`, status: "idea", notes: "", tags: [], due: null, company: "", created: "x", updated: "x" }));
  writeFileSync(join(r, "inbox/ideas.json"), JSON.stringify({ ideas: many }));
  assert.equal(addIdea(r, { title: "one too many" }).ok, false);
  rmSync(r, { recursive: true });
});

test("quick add: #tags and a trailing due date are pulled out, the rest is the title in order", () => {
  assert.deepEqual(parseQuickAdd("ask the SMS lead about a return offer #sms #career by 2026-12-01"), { title: "ask the SMS lead about a return offer", tags: ["sms", "career"], due: "2026-12-01" });
  assert.deepEqual(parseQuickAdd("#first write the post #blog"), { title: "write the post", tags: ["first", "blog"] });
  assert.deepEqual(parseQuickAdd("  plain   idea  "), { title: "plain idea", tags: [] });
  assert.deepEqual(parseQuickAdd("call back due 2026-11-20"), { title: "call back", tags: [], due: "2026-11-20" });
  assert.deepEqual(parseQuickAdd("by 2026-11-20"), { title: "by 2026-11-20", tags: [] }, "a date with no words before it is just the title");
  assert.deepEqual(parseQuickAdd("C# is not a tag"), { title: "C# is not a tag", tags: [] });
});

test("quick add: a real date lands on the idea, an impossible one is refused, an empty line is refused", () => {
  const r = root();
  const ok = addQuickIdea(r, "check placement dates #yourcollege by 2026-12-05");
  assert.deepEqual([ok.idea.title, ok.idea.tags, ok.idea.due], ["check placement dates", ["yourcollege"], "2026-12-05"]);
  assert.equal(addQuickIdea(r, "bad date by 2026-13-40").ok, false);
  assert.equal(addQuickIdea(r, "   ").ok, false);
  assert.equal(addQuickIdea(r, "#only #tags").ok, false, "tags alone are not an idea");
  assert.equal(listIdeas(r).length, 1);
  rmSync(r, { recursive: true });
});
