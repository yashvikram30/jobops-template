/** Which people can refer you for a posting, in what order, and what the lane rule reads from them. */
import test from "node:test";
import assert from "node:assert/strict";
import { referralsForJob, summarize, stateText, cleanWhy, pickMessage } from "./referral-match.mjs";
import { loadReferrals } from "./referrals.mjs";

const P = (o) => ({ name: "N", role: "Engineer", company: "Acme", job: "Acme, Backend Engineer", degree: "2nd", mutuals: "", state: "queued", group: "todo", date: "", why: "", url: "", drafts: [], raw: "", ...o });
const TODAY = "2026-11-07";

test("matches by company, not substring", () => {
  const r = referralsForJob([P({ name: "A" }), P({ name: "B", company: "Acme Robotics", job: "Acme Robotics, SWE" })], { company: "Acme (Backend, Pune)", role: "Backend" }, TODAY);
  assert.deepEqual(r.people.map((p) => p.name), ["A"]);
});

test("returns nothing for an unknown or empty company", () => {
  assert.equal(referralsForJob([P()], { company: "Nobody" }, TODAY).people.length, 0);
  assert.equal(referralsForJob([P()], { company: "" }, TODAY).people.length, 0);
  assert.equal(referralsForJob([], { company: "Acme" }, TODAY).summary.total, 0);
});

test("people for this posting rank above people for another posting at the same company", () => {
  const people = [
    P({ name: "Other", job: "Amazon, SDE Hyderabad FTC", company: "Amazon" }),
    P({ name: "Mine", job: "Amazon, Intern 2027 programme", company: "Amazon" }),
  ];
  const r = referralsForJob(people, { company: "Amazon (India SDE I Intern, 2027)", role: "Intern 2027 programme Bengaluru" }, TODAY);
  assert.deepEqual(r.people.map((p) => [p.name, p.scope]), [["Mine", "posting"], ["Other", "company"]]);
});

test("a heading with no role part belongs to every posting at the company", () => {
  const r = referralsForJob([P({ job: "Acme" })], { company: "Acme", role: "Anything" }, TODAY);
  assert.equal(r.people[0].scope, "posting");
});

test("ranking: replied, then waiting, then to-contact, then closed; 1st degree first", () => {
  const people = [
    P({ name: "Closed", state: "closed", group: "closed" }),
    P({ name: "Todo2nd", degree: "2nd" }),
    P({ name: "Todo1st", degree: "1st" }),
    P({ name: "Waiting", state: "ask-sent", group: "waiting", date: "2026-11-06" }),
    P({ name: "Replied", state: "replied", group: "replied" }),
  ];
  assert.deepEqual(referralsForJob(people, { company: "Acme", role: "Backend" }, TODAY).people.map((p) => p.name), ["Replied", "Waiting", "Todo1st", "Todo2nd", "Closed"]);
});

test("state text is plain words with a relative date", () => {
  assert.equal(stateText(P({ state: "ask-sent", date: "2026-11-05" }), TODAY), "Ask sent 2 days ago");
  assert.equal(stateText(P({ state: "invite-sent", date: "2026-11-06" }), TODAY), "Invite sent yesterday");
  assert.equal(stateText(P({ state: "nudged", date: TODAY }), TODAY), "Nudged today");
  assert.equal(stateText(P({ state: "accepted" }), TODAY), "Accepted your invite. Send the ask");
  assert.equal(stateText(P({ state: "referred" }), TODAY), "Referred you");
  assert.equal(stateText(P({ state: "queued" }), TODAY), "Not contacted yet");
});

test("summary: an ask sent, who is left to contact, referred, and all closed", () => {
  const s = summarize([{ name: "A", state: "ask-sent" }, { name: "B", state: "queued" }, { name: "C", state: "drafted" }, { name: "D", state: "no-reply" }]);
  assert.deepEqual([s.total, s.askSent, s.toContact, s.referred, s.allClosed], [4, true, 2, null, false]);
  assert.deepEqual(s.sentNames, ["A"]);
  assert.equal(summarize([{ name: "X", state: "referred" }]).referred, "X");
  assert.equal(summarize([{ name: "A", state: "no-reply" }, { name: "B", state: "dropped" }]).allClosed, true);
  assert.equal(summarize([]).allClosed, false);
  assert.equal(summarize([{ name: "R", state: "replied" }]).askSent, true, "a reply means an ask went out");
});

test("on the real referrals.md: every person is found when you ask for their own company", { skip: loadReferrals().length === 0 }, () => {
  const people = loadReferrals();
  assert.ok(people.length > 0, "the repo has referral rows");
  const misses = [];
  for (const p of people) {
    if (!p.company) continue;
    const found = referralsForJob(people, { company: p.company, role: "" }, TODAY).people;
    if (!found.some((x) => x.name === p.name)) misses.push(`${p.name} @ ${p.company}`);
  }
  assert.deepEqual(misses, [], "no person is lost by the company match");
  for (const p of people) {
    const r = referralsForJob([p], { company: p.company || p.job.split(",")[0], role: "" }, TODAY);
    for (const x of r.people) assert.ok(typeof x.stateText === "string" && x.stateText.length > 0, `${x.name} has a state text`);
  }
});

test("a profile URL at the end of a note is removed from the reason, since the name already links to it", () => {
  assert.equal(cleanWhy("2nd connection. Connect offered. https://www.linkedin.com/in/ayushsrivastwa/"), "2nd connection. Connect offered");
  assert.equal(cleanWhy("no url here."), "no url here");
  assert.equal(cleanWhy(""), "");
  const r = referralsForJob([P({ why: "A backend engineer. https://www.linkedin.com/in/x/" })], { company: "Acme", role: "Backend" }, TODAY);
  assert.equal(r.people[0].why, "A backend engineer");
});

const DR = [{ label: "Stage 1, invite note (186 chars)", text: "Hi Asha, I'm the user." }, { label: "Stage 2, the ask (after he accepts)", text: "Thanks for connecting." }, { label: "The one nudge (direct message, 1st degree)", text: "I wrote to you on 12 October." }];

test("pickMessage: someone not contacted gets the first message, an accepted invite gets the ask, a due nudge gets the nudge", () => {
  assert.deepEqual(pickMessage({ state: "queued", drafts: DR }), { label: "Stage 1, invite note", text: "Hi Asha, I'm the user." });
  assert.deepEqual(pickMessage({ state: "drafted", drafts: DR }), { label: "Stage 1, invite note", text: "Hi Asha, I'm the user." });
  assert.deepEqual(pickMessage({ state: "accepted", drafts: DR }), { label: "Stage 2, the ask", text: "Thanks for connecting." });
  assert.deepEqual(pickMessage({ state: "ask-sent", nudgeDue: true, drafts: DR }), { label: "The one nudge", text: "I wrote to you on 12 October." });
  assert.deepEqual(pickMessage({ state: "nudged", nudgeDue: true, drafts: DR }).label, "The one nudge");
});

test("pickMessage: nothing to send once it is sent and waiting, replied, referred or closed", () => {
  for (const state of ["invite-sent", "ask-sent", "sent", "replied", "referred", "no-reply", "closed", "dropped"]) assert.equal(pickMessage({ state, drafts: DR }), null, state);
  assert.equal(pickMessage({ state: "ask-sent", nudgeDue: false, drafts: DR }), null);
});

test("pickMessage: a first-degree connection's direct message counts as the first message, and an accepted person never gets the invite", () => {
  const direct = [{ label: "Direct message", text: "Hello Alex," }];
  assert.equal(pickMessage({ state: "queued", drafts: direct }).text, "Hello Alex,");
  assert.equal(pickMessage({ state: "accepted", drafts: [{ label: "Stage 1, invite note", text: "invite" }] }), null, "only an invite exists, and they already accepted");
  assert.equal(pickMessage({ state: "queued", drafts: [{ label: "The one nudge", text: "n" }] }), null, "a nudge is not a first message");
});

test("pickMessage: no drafts, blank drafts and missing fields are all null, never a throw", () => {
  assert.equal(pickMessage({ state: "queued" }), null);
  assert.equal(pickMessage({ state: "queued", drafts: [] }), null);
  assert.equal(pickMessage({ state: "queued", drafts: [{ label: "Stage 1", text: "   " }] }), null);
  assert.deepEqual(pickMessage({ state: "queued", drafts: [{ text: "no label but a text" }] }), { label: "Message", text: "no label but a text" });
});
