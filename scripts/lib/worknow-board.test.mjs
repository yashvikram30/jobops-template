/** Work now: what needs hands today, ranked. Pure, so every rule is tested with plain facts. */
import test from "node:test";
import assert from "node:assert/strict";
import { buildWorkNowRows } from "./worknow-board.mjs";
import { sweepReferrals } from "./referrals.mjs";

const TODAY = "2026-11-07";
const D = (o) => ({ id: "d1", company: "Acme", grade: "B", daysLeft: 5, draftedDays: 0, postedDays: 1, closes: null, askSent: false, askNames: [], toContact: 0, prepared: true, proceeding: false, ...o });
const L = (o) => ({ id: "l1", company: "Beta", grade: "A", tab: "new", daysLeft: 5, postedDays: 1, closes: null, ...o });
const run = (o) => buildWorkNowRows({ today: TODAY, ...o });
const kinds = (r) => r.reasons.map((x) => x.kind);

test("an empty board has nothing to do", () => {
  assert.deepEqual(run({}).counts, { now: 0, soon: 0 });
  assert.deepEqual(run({ drafts: [D()], leads: [L()] }).rows, [], "a calm draft and lead need nothing yet");
});

test("a referral ask that is out means apply directly now, naming who was asked", () => {
  const r = run({ drafts: [D({ askSent: true, askNames: ["Asha", "Ben"] })] });
  assert.equal(r.rows[0].tier, 1);
  assert.deepEqual(kinds(r.rows[0]), ["apply now"]);
  assert.match(r.rows[0].reasons[0].text, /Asha and Ben/);
  assert.equal(r.rows[0].tab, "drafts");
  assert.equal(r.rows[0].cardId, "d1");
});

test("apply-by: past and today are Do now, tomorrow is Soon, later is nothing", () => {
  assert.deepEqual([-3, 0].map((n) => run({ drafts: [D({ daysLeft: n })] }).rows[0].tier), [1, 1]);
  assert.match(run({ drafts: [D({ daysLeft: -3 })] }).rows[0].reasons[0].text, /3 days past/);
  assert.match(run({ drafts: [D({ daysLeft: -1 })] }).rows[0].reasons[0].text, /1 day past/);
  assert.match(run({ drafts: [D({ daysLeft: 0 })] }).rows[0].reasons[0].text, /Due today/);
  assert.equal(run({ drafts: [D({ daysLeft: 1 })] }).rows[0].tier, 2);
  assert.equal(run({ drafts: [D({ daysLeft: 2 })] }).rows.length, 0);
});

test("a posting closing within two days is Do now; further out or already closed is not", () => {
  assert.equal(run({ drafts: [D({ closes: "2026-11-09" })] }).rows[0].tier, 1);
  assert.match(run({ drafts: [D({ closes: "2026-11-07" })] }).rows[0].reasons[0].text, /closes today/);
  assert.equal(run({ drafts: [D({ closes: "2026-11-10" })] }).rows.length, 0);
  assert.equal(run({ drafts: [D({ closes: "2026-11-01" })] }).rows.length, 0, "an old close date is not a countdown");
});

test("a stale draft is Soon, from either an old posting or an old draft", () => {
  assert.deepEqual(kinds(run({ drafts: [D({ postedDays: 6 })] }).rows[0]), ["going stale"]);
  assert.deepEqual(kinds(run({ drafts: [D({ draftedDays: 3 })] }).rows[0]), ["going stale"]);
  assert.equal(run({ drafts: [D({ postedDays: 4, draftedDays: 2 })] }).rows.length, 0);
});

test("a fresh draft whose referral ask is not out is Soon: send the ask first", () => {
  const r = run({ drafts: [D({ toContact: 3, postedDays: 1 })] });
  assert.deepEqual(kinds(r.rows[0]), ["send ask"]);
  assert.match(r.rows[0].reasons[0].text, /3 people/);
  assert.match(run({ drafts: [D({ toContact: 1 })] }).rows[0].reasons[0].text, /1 person for/);
  assert.equal(run({ drafts: [D({ toContact: 3, postedDays: 9 })] }).rows[0].reasons.some((x) => x.kind === "send ask"), false, "an old posting is past the wait");
  assert.equal(run({ drafts: [D({ toContact: 3, askSent: true, askNames: ["A"] })] }).rows[0].reasons.some((x) => x.kind === "send ask"), false);
});

test("an unfinished folder is Soon and says Claude may still be working", () => {
  const r = run({ drafts: [D({ prepared: false })] });
  assert.deepEqual(kinds(r.rows[0]), ["waiting on Claude"]);
  assert.equal(r.rows[0].tier, 2);
});

test("one job with several reasons is one row at its most urgent tier", () => {
  const r = run({ drafts: [D({ askSent: true, askNames: ["A"], daysLeft: -2, postedDays: 8, prepared: false })] });
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].tier, 1);
  assert.deepEqual(kinds(r.rows[0]).sort(), ["apply by", "apply now", "going stale", "waiting on Claude"].sort());
  assert.deepEqual(r.counts, { now: 1, soon: 0 }, "a row is counted once, at its top tier");
});

test("leads: apply-by day to two days ago is Do now, older is Soon, tomorrow is Soon, and the tab is kept", () => {
  const a = run({ leads: [L({ daysLeft: -1, tab: "new" })] }).rows[0];
  assert.equal(a.tier, 1);
  assert.equal(a.tab, "new");
  assert.match(a.reasons[0].text, /Work it, or pass/);
  assert.equal(run({ leads: [L({ daysLeft: 0 })] }).rows[0].tier, 1);
  assert.equal(run({ leads: [L({ daysLeft: -2 })] }).rows[0].tier, 1);
  const old = run({ leads: [L({ daysLeft: -13 })] }).rows[0];
  assert.equal(old.tier, 2, "a lead whose window closed long ago is not urgent");
  assert.match(old.reasons[0].text, /13 days ago/);
  assert.equal(run({ leads: [L({ daysLeft: 1 })] }).rows[0].tier, 2);
  assert.equal(run({ leads: [L({ daysLeft: null })] }).rows.length, 0, "no date, no clock");
});

test("lower-grade leads never appear, however late they are", () => {
  assert.equal(run({ leads: [L({ daysLeft: -17, tab: "lower", grade: "C" }), L({ id: "l2", daysLeft: 0, tab: "lower", grade: "C" })] }).rows.length, 0);
});

test("a lead that already has a draft is left to the draft, matched on the company name without its parentheses", () => {
  const r = run({
    drafts: [D({ id: "d9", company: "Acme AI Intern", daysLeft: -1 })],
    leads: [L({ id: "l9", company: "Acme AI Intern (remote)", tab: "new", daysLeft: -1 })],
  });
  assert.deepEqual(r.rows.map((x) => x.id), ["d9"], "one row, for the draft");
});

test("follow-ups: first touch overdue, due today, and the second silence says do not send a third", () => {
  assert.match(run({ followups: [{ id: "f", company: "X", grade: "B", days: 3, second: false }] }).rows[0].reasons[0].text, /3 days overdue/);
  assert.match(run({ followups: [{ id: "f", company: "X", grade: "B", days: 0, second: false }] }).rows[0].reasons[0].text, /due today/);
  assert.match(run({ followups: [{ id: "f", company: "X", grade: "B", days: 2, second: true }] }).rows[0].reasons[0].text, /Do not send a third message/);
});

test("the referral sweep's plan becomes rows: backup and replies are Do now, no-reply and drop are Soon", () => {
  const P = (o) => ({ name: "N", role: "SDE", company: "Acme", job: "Acme, Backend", state: "queued", date: "", raw: "", url: "https://www.linkedin.com/in/n/", ...o });
  const people = [
    P({ name: "Silent", state: "ask-sent", date: "2026-11-05" }), P({ name: "Backup", state: "queued" }),
    P({ name: "Replied", job: "Beta, SWE", company: "Beta", state: "replied" }), P({ name: "Accepted", job: "Gamma, SWE", company: "Gamma", state: "accepted" }),
    P({ name: "Referred", job: "Delta, SWE", company: "Delta", state: "referred" }), P({ name: "Other", job: "Delta, SWE", company: "Delta", state: "queued" }),
  ];
  const r = run({ plan: sweepReferrals(people, TODAY), people });
  const by = Object.fromEntries(r.rows.map((x) => [x.who, x]));
  assert.equal(by.Silent.tier, 2); assert.equal(by.Silent.reasons[0].kind, "no reply");
  assert.equal(by.Backup.tier, 1); assert.equal(by.Backup.reasons[0].kind, "backup");
  assert.equal(by.Replied.reasons[0].kind, "replied");
  assert.equal(by.Accepted.reasons[0].kind, "accepted");
  assert.equal(by.Other.reasons[0].kind, "drop");
  assert.equal(by.Silent.url, "https://www.linkedin.com/in/n/");
  assert.match(by.Silent.sub, /SDE at Acme/);
});

test("a nudge due is Soon, and a person already in the plan is not listed twice", () => {
  const people = [{ name: "Nud", role: "E", company: "A", job: "A, B", state: "nudged", nudgeDue: true, raw: "" }, { name: "Rep", role: "E", company: "A", job: "A, B", state: "replied", nudgeDue: true, raw: "" }];
  const r = run({ plan: sweepReferrals(people, TODAY), people });
  assert.equal(r.rows.filter((x) => x.who === "Rep").length, 1);
  assert.equal(r.rows.find((x) => x.who === "Nud").reasons[0].kind, "nudge");
});

test("ordering: tier first, then rank, then the nearest deadline, then name", () => {
  const r = run({
    drafts: [D({ id: "a", company: "Zed", askSent: true, askNames: ["X"], daysLeft: 2 }), D({ id: "b", company: "Abe", askSent: true, askNames: ["X"], daysLeft: 0 }), D({ id: "c", company: "Mid", postedDays: 6 })],
    followups: [{ id: "f", company: "Fol", grade: "B", days: 1, second: false }],
  });
  assert.deepEqual(r.rows.map((x) => x.who), ["Abe", "Zed", "Fol", "Mid"]);
  assert.equal(r.rows[0].tier, 1);
  assert.equal(r.rows[r.rows.length - 1].who, "Mid", "the soon row is last");
  const tiers = r.rows.map((x) => x.tier);
  assert.deepEqual(tiers, [...tiers].sort((p, q) => p - q), "tiers never go backwards");
});

test("rows are plain data: nothing in a row is a function or an undefined hole the page could trip on", () => {
  const r = run({ drafts: [D({ askSent: true, askNames: ["A"] })], leads: [L({ daysLeft: 0 })], followups: [{ id: "f", company: "X", grade: "B", days: 1, second: false }] });
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(r)));
  for (const row of r.rows) { assert.ok(row.id && row.who && row.tab); assert.ok(row.reasons.length > 0); for (const x of row.reasons) assert.ok(x.kind && x.text); }
});

test("referral rows carry the message to send now: the invite for a backup, the ask for an accept, the nudge when due, nothing for a reply", () => {
  const DRAFTS = [{ label: "Stage 1, invite note", text: "INVITE" }, { label: "Stage 2, the ask", text: "ASK" }, { label: "The one nudge", text: "NUDGE" }];
  const P = (o) => ({ name: "N", role: "SDE", company: "Acme", job: "Acme, Backend", state: "queued", date: "", raw: "", url: "https://www.linkedin.com/in/n/", drafts: DRAFTS, ...o });
  const people = [
    P({ name: "Silent", state: "ask-sent", date: "2026-11-05" }), P({ name: "Backup", state: "queued" }),
    P({ name: "Accepted", job: "G, SWE", company: "G", state: "accepted" }), P({ name: "Replied", job: "B, SWE", company: "B", state: "replied" }),
    P({ name: "Nudge", job: "N, SWE", company: "N", state: "nudged", nudgeDue: true }),
  ];
  const r = run({ plan: sweepReferrals(people, TODAY), people });
  const by = Object.fromEntries(r.rows.map((x) => [x.who, x]));
  assert.equal(by.Backup.message.text, "INVITE");
  assert.equal(by.Accepted.message.text, "ASK");
  assert.equal(by.Nudge.message.text, "NUDGE");
  assert.equal(by.Replied.message, undefined, "a reply is read, not answered with a template");
  assert.equal(by.Silent.message, undefined, "an ask that was sent is waiting; the sweep closes it");
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(r)));
});
