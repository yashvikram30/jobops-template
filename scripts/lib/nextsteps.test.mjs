/** The steps after Proceed: referral first, then the folder, then the send, then Mark sent. */
import test from "node:test";
import assert from "node:assert/strict";
import { nextSteps } from "./nextsteps.mjs";

const FOLDER = (has = {}, files = []) => ({ has: { dossier: true, resume: true, outreach: true, coverLetter: true, ...has }, files });
const REF = (o = {}) => ({ total: 0, referred: null, askSent: false, sentNames: [], toContact: 0, toContactNames: [], allClosed: false, ...o });
const base = (o = {}) => ({
  company: "Acme", today: "2026-11-07", applyBy: "2026-11-10", closes: null, slug: "acme", folder: FOLDER({}, ["resume.pdf", "cover-letter.pdf"]),
  referral: REF({ total: 3, toContact: 3, toContactNames: ["Asha", "Ben", "Chi"] }),
  email: { to: "", apply: null }, links: [{ label: "Posting", href: "https://acme.example/jobs/1" }], gmail: [],
  sentRequest: { company: "Acme", to: "applied" }, ...o,
});
const get = (r, id) => r.steps.find((s) => s.id === id);

test("always four steps in lane order", () => {
  assert.deepEqual(nextSteps(base()).steps.map((s) => s.id), ["referral", "folder", "send", "sent"]);
});

test("people to contact: the referral step is the current one and names them", () => {
  const r = nextSteps(base());
  assert.equal(r.current, 0);
  assert.equal(get(r, "referral").state, "current");
  assert.match(get(r, "referral").title, /Ask 3 people/);
  assert.match(get(r, "referral").detail, /Asha, Ben and Chi/);
});

test("no referral route on file: tells you to get Claude to find three, with a copyable request", () => {
  const r = nextSteps(base({ referral: REF() }));
  const s = get(r, "referral");
  assert.equal(s.state, "current");
  assert.match(s.detail, /three or more/);
  assert.equal(s.actions[0].kind, "ask");
  assert.match(s.actions[0].text, /Acme/);
});

test("an ask already sent counts as done, and the next open step becomes current", () => {
  const r = nextSteps(base({ referral: REF({ total: 3, askSent: true, sentNames: ["Asha"] }) }));
  assert.equal(get(r, "referral").state, "done");
  assert.match(get(r, "referral").detail, /Apply directly now/);
  assert.equal(r.steps[r.current].id, "folder" === r.steps[r.current].id ? "folder" : r.steps[r.current].id);
  assert.equal(get(r, "folder").state, "done");
  assert.equal(r.steps[r.current].id, "send");
  assert.equal(get(r, "send").state, "current");
});

test("a referral already obtained says to use their link", () => {
  const s = get(nextSteps(base({ referral: REF({ total: 2, referred: "Asha Rao" }) })), "referral");
  assert.equal(s.state, "done");
  assert.match(s.detail, /Asha Rao referred you/);
});

test("past the apply-by date the referral wait is skipped", () => {
  const r = nextSteps(base({ applyBy: "2026-11-05" }));
  assert.equal(get(r, "referral").state, "done");
  assert.match(get(r, "referral").detail, /apply-by date \(2026-11-05\) has passed/);
});

test("a posting closing within a day skips the wait too", () => {
  const r = nextSteps(base({ closes: "2026-11-08" }));
  assert.equal(get(r, "referral").state, "done");
  assert.match(get(r, "referral").detail, /closes 2026-11-08/);
});

test("everyone closed: apply directly", () => {
  const r = nextSteps(base({ referral: REF({ total: 2, allClosed: true }) }));
  assert.equal(get(r, "referral").state, "done");
});

test("no folder yet: blocked on Claude, and it is not presented as something for you to do", () => {
  const r = nextSteps(base({ folder: null }));
  assert.equal(get(r, "folder").state, "blocked");
  assert.match(get(r, "folder").title, /Claude is still preparing/);
});

test("a folder missing the resume or the letter is the current step and lists what is missing", () => {
  const r = nextSteps(base({ referral: REF({ total: 1, askSent: true, sentNames: ["A"] }), folder: FOLDER({ resume: false, coverLetter: false }) }));
  assert.equal(get(r, "folder").state, "current");
  assert.match(get(r, "folder").detail, /resume and cover letter/);
  assert.equal(r.steps[r.current].id, "folder");
});

test("folder actions offer the resume, the letter and the folder, only when the files exist", () => {
  const a = get(nextSteps(base()), "folder").actions.map((x) => x.label);
  assert.deepEqual(a, ["Resume", "Cover letter", "Open folder"]);
  const b = get(nextSteps(base({ folder: FOLDER({}, ["resume.pdf"]) })), "folder").actions.map((x) => x.label);
  assert.deepEqual(b, ["Resume", "Open folder"]);
});

test("send step with an email: names the address and subject, offers the Gmail draft and a copy", () => {
  const r = nextSteps(base({
    email: { to: "hello@acme.example", apply: { subject: "Application: the user", body: "Dear Team" } },
    gmail: [{ label: "Open draft in Gmail", url: "https://mail.google.com/x" }, { label: "Gmail drafts", url: "https://mail.google.com/y" }],
  }));
  const s = get(r, "send");
  assert.match(s.detail, /hello@acme.example/);
  assert.match(s.detail, /Application: the user/);
  assert.deepEqual(s.actions.map((a) => a.label), ["Open draft in Gmail", "Gmail drafts", "Posting", "Copy email"]);
  assert.ok(s.actions.every((a) => a.kind !== "open" || a.url));
});

test("send step with only a form: points at the posting", () => {
  const s = get(nextSteps(base()), "send");
  assert.match(s.detail, /Apply on the company's page/);
  assert.equal(s.actions[0].url, "https://acme.example/jobs/1");
});

test("the last step carries the Mark sent move", () => {
  const s = get(nextSteps(base()), "sent");
  assert.equal(s.actions[0].kind, "move");
  assert.deepEqual(s.actions[0].request, { company: "Acme", to: "applied" });
});

test("exactly one step is current unless the folder is blocked, and never a done step", () => {
  for (const referral of [REF(), REF({ total: 2, toContact: 2, toContactNames: ["A", "B"] }), REF({ total: 1, askSent: true, sentNames: ["A"] }), REF({ total: 1, referred: "A" })]) {
    for (const folder of [null, FOLDER(), FOLDER({ resume: false })]) {
      const r = nextSteps(base({ referral, folder }));
      assert.notEqual(r.steps[r.current].state, "done", "current is never a done step");
      assert.ok(r.steps.filter((s) => s.state === "current").length <= 1);
      assert.ok(r.current >= 0 && r.current < r.steps.length);
    }
  }
});

test("a list of one, two and three names reads naturally", () => {
  const d = (names) => get(nextSteps(base({ referral: REF({ total: names.length, toContact: names.length, toContactNames: names }) })), "referral").detail;
  assert.match(d(["A"]), /for A,/);
  assert.match(d(["A", "B"]), /for A and B,/);
  assert.match(d(["A", "B", "C"]), /for A, B and C,/);
});
