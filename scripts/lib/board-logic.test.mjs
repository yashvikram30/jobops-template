/** Gmail links, outreach parsing and the proceed flag. Pure or temp-root; nothing touches the real repo. */
import test from "node:test";
import assert from "node:assert/strict";
import { gmailLinks } from "./gmail.mjs";
import { readOutreach, gmailUrl, applicationBlock } from "./outreach-read.mjs";
import { setProceeding, proceedingSet } from "./board-state.mjs";
import { fixture } from "./tx-fixture.mjs";

const BLOCK = { subject: "Application: the user & Co", body: "Dear Team,\nHello #1" };

test("a draft with an address offers the compose window first, on the sending account", () => {
  const l = gmailLinks({ company: "Acme", to: "hello@acme.example", block: BLOCK, status: "drafted" });
  assert.equal(l[0].label, "Open draft in Gmail");
  assert.equal(l[0].primary, true);
  assert.match(l[0].url, /^https:\/\/mail\.google\.com\/mail\/u\/3\/\?view=cm&fs=1&to=hello%40acme\.example&su=Application%3A%20the%20user%20%26%20Co&body=/);
  assert.deepEqual(l.map((x) => x.label), ["Open draft in Gmail", "Gmail drafts", "Sent thread", "Replies"]);
});

test("a draft with no address searches the drafts folder first", () => {
  const l = gmailLinks({ company: "Acme (Backend, Pune)", status: "drafted" });
  assert.equal(l[0].label, "Gmail drafts");
  assert.match(l[0].url, /#search\/in%3Adrafts%20Acme%20Backend%2C?.*Pune|#search\/in%3Adrafts%20Acme/);
  assert.ok(!l.some((x) => /compose|view=cm/.test(x.url)));
});

test("a sent application opens its thread first, and replies are searched on the resume account", () => {
  const l = gmailLinks({ company: "Acme", to: "hello@acme.example", status: "sent" });
  assert.equal(l[0].label, "Sent thread");
  assert.match(l[0].url, /\/mail\/u\/3\/#search\/to%3Ahello%40acme\.example$/);
  const replies = l.find((x) => x.label === "Replies");
  assert.match(replies.url, /\/mail\/u\/2\/#search\/from%3Aacme\.example$/);
});

test("a sent application with no address falls back to a sent-mail search by company name", () => {
  const l = gmailLinks({ company: "Zeta Labs", status: "followed-up" });
  assert.equal(l[0].label, "Sent mail");
  assert.match(l[0].url, /in%3Asent%20Zeta%20Labs/);
});

test("every link is a mail.google.com URL and exactly one is primary", () => {
  for (const status of ["drafted", "hold", "sent", "followed-up", "replied", "rejected"]) {
    for (const to of ["", "a@b.example"]) {
      const l = gmailLinks({ company: "A (x) & B", to, block: to ? BLOCK : null, status });
      assert.ok(l.every((x) => x.url.startsWith("https://mail.google.com/mail/u/")), status);
      assert.equal(l.filter((x) => x.primary).length, 1);
    }
  }
});

test("outreach.md: the recipient comes from the intro and sections without a subject are skipped", () => {
  const f = fixture({ folders: ["acme"] });
  f.write("applications/acme/outreach.md", [
    "# Acme: outreach", "", "Send to hello@acme.example (published on the careers page).", "",
    "## Application email", "", "**Subject:** Application: the user", "", "Dear Team,", "", "I am writing.", "", "(about 40 words)", "",
    "## Notes for the user", "", "No subject here.", "",
    "## Follow-up (7 days)", "", "**Subject:** Re: Application: the user", "", "A short nudge.", "",
  ].join("\n"));
  const o = readOutreach(f.root, "acme");
  assert.equal(o.to, "hello@acme.example");
  assert.deepEqual(o.blocks.map((b) => b.title), ["Application email", "Follow-up (7 days)"]);
  assert.equal(o.blocks[0].body, "Dear Team,\n\nI am writing.");
  assert.equal(applicationBlock(o.blocks).title, "Application email");
  assert.match(gmailUrl(o.to, o.blocks[0]), /to=hello%40acme\.example/);
  f.done();
});

test("outreach.md: a missing file and a path-like slug are both empty, never an error or a traversal", () => {
  const f = fixture();
  assert.deepEqual(readOutreach(f.root, "nope"), { to: "", blocks: [] });
  assert.deepEqual(readOutreach(f.root, "../inbox"), { to: "", blocks: [] });
  assert.deepEqual(readOutreach(f.root, ""), { to: "", blocks: [] });
  f.done();
});

test("proceed: set, read, clear, and repeat presses are no-ops", () => {
  const f = fixture();
  const h = "a1b2c3d4e5f6";
  assert.equal(setProceeding(f.root, h, true, "2026-11-07").noop, false);
  assert.equal(setProceeding(f.root, h, true, "2026-11-07").noop, true);
  assert.ok(proceedingSet(f.root).has(h));
  assert.equal(setProceeding(f.root, h, false).noop, false);
  assert.equal(setProceeding(f.root, h, false).noop, true);
  assert.equal(proceedingSet(f.root).size, 0);
  f.done();
});

test("proceed: only a draft id is accepted", () => {
  const f = fixture();
  for (const bad of ["", "xyz", "A1B2C3D4E5F6", "../../etc/passwd", "a1b2c3d4e5f", "a1b2c3d4e5f6a"]) assert.equal(setProceeding(f.root, bad, true).ok, false, bad);
  f.done();
});

test("proceed survives a missing or corrupt state file", () => {
  const f = fixture();
  assert.equal(proceedingSet(f.root).size, 0);
  f.write("inbox/.web-state.json", "{not json");
  assert.equal(proceedingSet(f.root).size, 0);
  assert.equal(setProceeding(f.root, "a1b2c3d4e5f6", true).ok, true);
  f.done();
});
