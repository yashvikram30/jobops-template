/**
 * The Next.js Analytics page draws what buildAnalytics() returns. This pins the fields it reads, against the real
 * repo (read only), so a change to the analytics script that would blank a chart fails here and not on the page.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { buildAnalytics } from "../analytics.mjs";

const a = buildAnalytics();
const arr = (x, name) => { assert.ok(Array.isArray(x), `${name} is an array`); return x; };

test("kpi has the numbers the page writes in sentences", { skip: !(a.kpi && a.kpi.applied > 0) }, () => {
  for (const k of ["applied", "waiting", "inPlay", "closed", "drafted", "heard", "heardRate", "medianDays", "leadsOpen", "last7", "prev7"]) assert.equal(typeof a.kpi[k], "number", `kpi.${k}`);
  assert.ok(a.kpi.heardRate >= 0 && a.kpi.heardRate <= 1);
  assert.ok(a.kpi.heard <= a.kpi.applied);
});

test("funnel steps carry a label, a value and a note, and never grow down the funnel", () => {
  const f = arr(a.funnel, "funnel");
  assert.ok(f.length >= 3);
  for (const s of f) { assert.equal(typeof s.k, "string"); assert.equal(typeof s.v, "number"); assert.equal(typeof s.note, "string"); }
  assert.ok(f[0].v >= f[f.length - 1].v, "the funnel narrows");
});

test("sends per day: dates in order, grade counts that add up to the total", () => {
  const d = arr(a.perDay, "perDay");
  assert.ok(d.length > 7);
  for (let i = 0; i < d.length; i++) {
    assert.match(d[i].d, /^\d{4}-\d{2}-\d{2}$/);
    if (i) assert.ok(d[i].d > d[i - 1].d, "days ascend");
    for (const g of ["A", "B", "C", "D", "total"]) assert.equal(typeof d[i][g], "number", `perDay.${g}`);
    assert.equal(d[i].A + d[i].B + d[i].C + d[i].D, d[i].total);
  }
});

test("answer rates by channel, grade and framing are rows with a rate between 0 and 1 and a thin-sample flag", () => {
  for (const key of ["byChannel", "byGrade", "byFraming"]) {
    for (const r of arr(a[key], key)) {
      assert.equal(typeof r.k, "string"); assert.equal(typeof r.n, "number"); assert.equal(typeof r.heard, "number"); assert.equal(typeof r.thin, "boolean");
      assert.ok(r.heard <= r.n, `${key} ${r.k}: heard cannot exceed sent`);
      assert.ok(r.rate >= 0 && r.rate <= 1, `${key} ${r.k}: rate in range`);
    }
  }
});

test("answer-time buckets, weekday counts, drafts waiting, lead flow, referral mix and scout health are all arrays of plain rows", () => {
  for (const r of arr(a.buckets, "buckets")) { assert.equal(typeof r.k, "string"); assert.equal(typeof r.v, "number"); }
  assert.equal(arr(a.weekday, "weekday").length, 7);
  for (const r of arr(a.draftedAge, "draftedAge")) { assert.equal(typeof r.company, "string"); assert.equal(typeof r.age, "number"); }
  for (const r of arr(a.leadGrade, "leadGrade")) for (const k of ["open", "done", "passed"]) assert.equal(typeof r[k], "number");
  for (const r of arr(a.refMix, "refMix")) { assert.equal(typeof r.k, "string"); assert.equal(typeof r.v, "number"); }
  for (const r of arr(a.channels, "channels")) { assert.equal(typeof r.name, "string"); assert.equal(typeof r.status, "string"); }
  for (const s of arr(a.insights, "insights")) assert.equal(typeof s, "string");
});

test("the whole result survives JSON, which is how it crosses from the server to the page", () => {
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(a)));
});
