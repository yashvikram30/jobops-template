// Self-test for sweepReferrals (the referral lane's failure and backup rules). Run: node scripts/lib/referrals.sweep.test.mjs
import assert from "node:assert/strict";
import { sweepReferrals, nextDay } from "./referrals.mjs";

const P = (name, state, date, job = "Acme, SWE", raw = "") => ({ name, state, date, job, raw: raw || `- **${name}** state: ${state}` });
const kinds = (a) => a.map((x) => `${x.type}:${x.person.name}`);

assert.equal(nextDay("2026-11-30"), "2026-12-01");
// inside the 24 hours: nothing happens
assert.deepEqual(sweepReferrals([P("A", "invite-sent", "2026-11-04"), P("B", "queued", "2026-11-04")], "2026-11-04"), []);
// a day later: the sender is marked no-reply and the backup is activated
assert.deepEqual(kinds(sweepReferrals([P("A", "invite-sent", "2026-11-04"), P("B", "queued", "2026-11-04")], "2026-11-05")), ["no-reply:A", "promote:B"]);
// a live second person means no promotion yet
assert.deepEqual(kinds(sweepReferrals([P("A", "invite-sent", "2026-11-01"), P("B", "ask-sent", "2026-11-05"), P("C", "queued", "2026-11-04")], "2026-11-05")), ["no-reply:A"]);
// no backup left: apply directly
assert.deepEqual(kinds(sweepReferrals([P("A", "ask-sent", "2026-11-01")], "2026-11-05")), ["no-reply:A", "direct:A"]);
// a backup already activated is not activated twice
assert.deepEqual(kinds(sweepReferrals([P("A", "no-reply", "2026-11-05"), P("B", "queued", "2026-11-05", "Acme, SWE", "- **B** state: queued **BACKUP ACTIVE 2026-11-05**")], "2026-11-06")), []);
// a referral obtained drops everyone else who is still open
assert.deepEqual(kinds(sweepReferrals([P("A", "referred", "2026-11-04"), P("B", "queued", "2026-11-04"), P("C", "invite-sent", "2026-11-03"), P("D", "dropped", "2026-11-01")], "2026-11-05")), ["drop:B", "drop:C"]);
// a person closing the route for the job drops the others
assert.deepEqual(kinds(sweepReferrals([P("A", "closed", "2026-11-04", "Acme, SWE", "- **A** state: closed [job-closed]"), P("B", "queued", "2026-11-04")], "2026-11-05")), ["drop:B"]);
// jobs are independent
assert.deepEqual(kinds(sweepReferrals([P("A", "invite-sent", "2026-11-01", "X"), P("B", "queued", "2026-11-01", "Y")], "2026-11-05")), ["no-reply:A", "direct:A"]);
// replies and accepts are surfaced, never closed
assert.deepEqual(kinds(sweepReferrals([P("A", "replied", "2026-11-04"), P("B", "accepted", "2026-11-04", "Z")], "2026-11-05")), ["read:A", "read:B"]);
console.log("referrals.sweep.test: ok");
