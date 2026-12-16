import test from "node:test";
import assert from "node:assert/strict";
import { buildDigest, yearsBar } from "./careers-digest.mjs";

test("yearsBar reads the stated bar from the body", () => {
  assert.equal(yearsBar("You have 5+ years of experience in Java"), 5);
  assert.equal(yearsBar("3-5 years experience"), 3);
  assert.equal(yearsBar("no bar here"), null);
});

test("digest keeps India and remote seats only, whatever their status", () => {
  const rows = [
    { company: "HP", title: "Agentic AI Engineer", location: "Bengaluru, India", text: "build agents" },
    { company: "Stripe", title: "Security Engineer", location: "US-Remote", text: "5+ years of experience" },
    { company: "Coinbase", title: "SWE", location: "New York", text: "x" },
  ];
  const d = buildDigest(rows, (r) => ({ status: r.company === "HP" ? "seen" : "new" }));
  assert.equal(d.length, 2);
  assert.equal(d[0].company, "Stripe"); // new before seen
  assert.equal(d[0].years, 5);
  assert.match(d[1].reads, /years not stated/);
});

test("a seat the filters dropped is still listed with its reason", () => {
  const d = buildDigest([{ company: "Akamai", title: "Data Engineer", location: "Bangalore", text: "x" }],
    () => ({ status: "keyword-miss", reason: "no stack word in the body" }));
  assert.equal(d[0].status, "keyword-miss");
  assert.equal(d[0].reason, "no stack word in the body");
});

test("yearsBar reads the other common phrasings", () => {
  assert.equal(yearsBar("Minimum 2 years in backend work"), 2);
  assert.equal(yearsBar("Experience of 4 years with Java"), 4);
  assert.equal(yearsBar("3 to 5 years of experience"), 3);
});

test("SDE 2 and Engineer II titles are marked level-2 and sorted last", () => {
  const d = buildDigest([
    { company: "Fam", title: "SDE 2 Infra", location: "Bengaluru", text: "x" },
    { company: "Akamai", title: "Data Engineer II", location: "India", text: "x" },
    { company: "OpenAI", title: "Applied AI Engineer", location: "Delhi, India", text: "x" },
  ], () => ({ status: "new" }));
  assert.equal(d[0].company, "OpenAI");
  assert.deepEqual(d.slice(1).map((x) => x.status), ["level-2", "level-2"]);
});
