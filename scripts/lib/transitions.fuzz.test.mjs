/**
 * Invariants under random use. For many seeded runs, apply hundreds of random moves (work it, pass, mark sent,
 * follow-up, ghosted, replied, undo, stale and ambiguous presses) and after every single one check that the files
 * are still well formed and still agree with each other, that a refused move changed nothing, and that undoing
 * the whole run in reverse restores the original bytes. Deterministic: a failure prints its seed.
 * Run: node --test scripts/lib/transitions.fuzz.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { moveJob, undoMove, readJournal, lineHash, EDGES } from "./transitions.mjs";
import { parseStatus } from "./state.mjs";
import { fixture, lead, row } from "./tx-fixture.mjs";

function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const COMPANIES = ["Acme", "Beta Labs", "Gamma", "Delta Co", "Amazon", "Zeta"];
const MOVES = ["drafted", "passed", "applied", "followed-up", "ghosted", "replied", "closed", "hold"];
const VALID = new Set(Object.keys(EDGES).concat(["needs-review"]));

function build() {
  return fixture({
    leads: [
      lead("Acme"), lead("Beta Labs"), lead("Gamma", "d"), lead("Delta Co", "x"), lead("Zeta"),
      lead("Amazon", " ", " | SDE I Intern"), lead("Amazon", " ", " | SDE I FTC"), lead("Amazon", "x", " | old SDE"),
    ],
    tracker: [
      row("Gamma", "drafted 2026-11-01"),
      row("Beta Labs", "sent 2026-10-20", "2026-10-27"),
      row("Amazon", "sent 2026-10-01", "2026-10-08", "Old role"),
      row("Delta Co", "rejected 2026-10-02"),
    ],
  });
}

function checkInvariants(f, initial, seed, step) {
  const where = `seed ${seed} step ${step}`;
  const leads = f.read("inbox/leads.md").split("\n");
  const leadLines = leads.filter((l) => /^- \[.\] \*\*/.test(l));
  assert.equal(leadLines.length, initial.leadCount, `${where}: lead lines are never added or removed`);
  for (const l of leadLines) assert.match(l, /^- \[[ dx]\] \*\*.+?\*\*/, `${where}: bad lead line ${l.slice(0, 40)}`);

  const tr = f.read("applications/tracker.md").split("\n");
  const rows = tr.filter((l) => l.startsWith("| ") && !/^\| date /.test(l) && !/^\|-/.test(l));
  for (const r of rows) {
    assert.equal(r.split("|").length, 12, `${where}: a tracker line is glued or short: ${r.slice(0, 60)}`);
    const status = parseStatus(r.split("|")[8]).status;
    assert.ok(status && VALID.has(status), `${where}: unparseable status in ${r.slice(0, 80)}`);
  }
  // Agreement between the stores: a passed lead never keeps a drafted row for the same company key.
  for (const c of COMPANIES) {
    const passed = leadLines.filter((l) => l.includes(`**${c}**`) && l.startsWith("- [x]")).length;
    const open = leadLines.filter((l) => l.includes(`**${c}**`) && !l.startsWith("- [x]")).length;
    const drafted = rows.filter((r) => r.split("|")[2].trim() === c && /drafted/.test(r.split("|")[8])).length;
    if (passed > 0 && open === 0) assert.equal(drafted, 0, `${where}: ${c} is passed everywhere but still has a drafted row`);
  }
  // the header and the title are untouched
  assert.equal(tr[0], "# Application Tracker", where);
  assert.equal(tr[2], initial.header, where);
}

test("random moves keep both files well formed, consistent, and fully undoable", () => {
  let moves = 0, refused = 0, undone = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const f = build();
    const rand = rng(seed);
    const pick = (a) => a[Math.floor(rand() * a.length)];
    const original = [f.read("inbox/leads.md"), f.read("applications/tracker.md")];
    const initial = { leadCount: original[0].split("\n").filter((l) => /^- \[.\] \*\*/.test(l)).length, header: original[1].split("\n")[2] };
    const stack = [];

    for (let step = 0; step < 45; step++) {
      const before = [f.read("inbox/leads.md"), f.read("applications/tracker.md")];
      const roll = rand();
      let r;
      if (roll < 0.14 && stack.length) {
        const id = stack.pop();
        r = undoMove(id, f.opts);
        assert.equal(r.ok, true, `seed ${seed} step ${step}: undo of the latest move must work (${r.message})`);
        undone++;
      } else {
        const company = pick(COMPANIES);
        const to = pick(MOVES);
        const input = { company, to, noGithub: true, today: "2026-11-07", info: { role: "Role X", grade: "B" } };
        // sometimes pin a real line by hash, sometimes a stale one
        if (rand() < 0.35) {
          const lines = f.read("inbox/leads.md").split("\n").filter((l) => l.includes(`**${company}**`));
          if (lines.length) input.leadHash = rand() < 0.15 ? "deadbeef0000" : lineHash(pick(lines));
        }
        if (rand() < 0.2) {
          const lines = f.read("applications/tracker.md").split("\n").filter((l) => l.split("|")[2]?.trim() === company);
          if (lines.length) input.trackerHash = lineHash(pick(lines));
        }
        r = moveJob(input, f.opts);
        moves++;
        if (r.ok) { if (r.id) stack.push(r.id); }
        else {
          refused++;
          assert.ok(r.code && r.message, `seed ${seed} step ${step}: a refusal carries a code and a message`);
          assert.deepEqual([f.read("inbox/leads.md"), f.read("applications/tracker.md")], before, `seed ${seed} step ${step}: a refused move (${r.code}) must change nothing`);
        }
        if (r.ok && r.noop) assert.deepEqual([f.read("inbox/leads.md"), f.read("applications/tracker.md")], before, `seed ${seed} step ${step}: a no-op must change nothing`);
      }
      checkInvariants(f, initial, seed, step);
    }

    // unwind everything still on the stack, newest first: the original bytes must come back
    while (stack.length) { const u = undoMove(stack.pop(), f.opts); assert.equal(u.ok, true, `seed ${seed}: unwinding failed: ${u.message}`); }
    assert.deepEqual([f.read("inbox/leads.md"), f.read("applications/tracker.md")], original, `seed ${seed}: undoing every move must restore the original files`);
    for (const e of readJournal(f.root)) assert.ok(e.id && e.at && Array.isArray(e.changes), `seed ${seed}: malformed journal entry`);
    f.done();
  }
  assert.ok(moves > 1500, "the run exercised plenty of moves");
  assert.ok(refused > 100, "the run exercised plenty of refusals");
  assert.ok(undone > 50, "the run exercised plenty of undos");
});

test("undoing an older move after later moves either works or refuses with CONFLICT, never half-applies", () => {
  for (let seed = 100; seed < 130; seed++) {
    const f = build();
    const rand = rng(seed);
    const pick = (a) => a[Math.floor(rand() * a.length)];
    const ids = [];
    for (let i = 0; i < 20; i++) {
      const r = moveJob({ company: pick(COMPANIES), to: pick(MOVES), noGithub: true, info: { role: "R" } }, f.opts);
      if (r.ok && r.id) ids.push(r.id);
    }
    if (!ids.length) { f.done(); continue; }
    const id = pick(ids);
    const before = [f.read("inbox/leads.md"), f.read("applications/tracker.md")];
    const u = undoMove(id, f.opts);
    if (!u.ok) {
      assert.ok(["CONFLICT", "IO", "NOT_FOUND"].includes(u.code), `seed ${seed}: unexpected undo failure ${u.code}`);
      assert.deepEqual([f.read("inbox/leads.md"), f.read("applications/tracker.md")], before, `seed ${seed}: a refused undo must change nothing`);
    }
    f.done();
  }
});
