#!/usr/bin/env node
// Query and update profile/company-playbook.json (the per-company experience DB).
// Usage:
//   node scripts/company-playbook.mjs list
//   node scripts/company-playbook.mjs get <company>
//   node scripts/company-playbook.mjs brief <company>    (run before applying: rules, who can refer, sequence, past applications)
//   node scripts/company-playbook.mjs recorded <company> (exit 1 if nothing was stored today; mark-processed calls it)
//   node scripts/company-playbook.mjs rules              (every rule, grouped by kind)
//   node scripts/company-playbook.mjs add-rule <company> <kind> "<text>"
//   node scripts/company-playbook.mjs add-contact <company> "<name>" "<note>"
//   node scripts/company-playbook.mjs set-contact <company> "<name>" <state> ["<note>"]
//   node scripts/company-playbook.mjs add-event <company> "<job>" "<what>" "<source>"
//   node scripts/company-playbook.mjs render             (writes profile/company-playbook.md)
import fs from "node:fs";
import path from "node:path";
import { loadReferrals } from "./lib/referrals.mjs";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "profile/company-playbook.json");
const db = JSON.parse(fs.readFileSync(file, "utf8"));
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const touch = (c) => { c.touched = today(); return c; };
const save = () => fs.writeFileSync(file, JSON.stringify(db, null, 2) + "\n");

function find(q) {
  const s = slugify(q);
  const hits = db.companies.filter((c) => c.slug === s || c.slug.includes(s) || slugify(c.name).includes(s));
  const exact = hits.find((c) => c.slug === s);
  return exact ? [exact] : hits;
}
function must(q) {
  const h = find(q);
  if (h.length !== 1) {
    console.error(h.length ? `Ambiguous: ${h.map((c) => c.slug).join(", ")}` : `No company "${q}". Create it with add-rule.`);
    process.exit(1);
  }
  return h[0];
}
function ensure(q) {
  const h = find(q);
  if (h.length === 1) return h[0];
  if (h.length > 1) { console.error(`Ambiguous: ${h.map((c) => c.slug).join(", ")}`); process.exit(1); }
  const c = { slug: slugify(q), name: q, rules: [], contacts: [], order_of_play: [], events: [] };
  db.companies.push(c);
  return c;
}
function show(c) {
  const out = [`## ${c.name}`];
  for (const r of c.rules) out.push(`- RULE [${r.kind}] ${r.text} (since ${r.since})`);
  if (c.order_of_play.length) out.push("- Order of play:", ...c.order_of_play.map((x, i) => `  ${i + 1}. ${x}`));
  for (const p of c.contacts) out.push(`- Contact: ${p.name}${p.role ? ", " + p.role : ""}${p.relation ? " (" + p.relation + ")" : ""} | ${p.state}${p.note ? " | " + p.note : ""}${p.profile ? " | " + p.profile : ""}`);
  for (const e of c.events) out.push(`- ${e.date}${e.job ? " [" + e.job + "]" : ""}: ${e.what} (${e.source})`);
  return out.join("\n");
}


const DEAD = new Set(["declined-dm", "closed", "dropped", "no-reply"]);
async function brief(q) {
  const hits = find(q);
  const co = hits.length === 1 ? hits[0] : null;
  const name = co ? co.name : q;
  const out = [`# Brief: ${name}`, "", "## STEP 0, BEFORE ANYTHING ELSE: verify the posting (the user, 2026-12-07)", `Open the exact posting and run: node scripts/verify-posting.mjs <posting-url>. A LinkedIn post, a scout row or a generic careers page is not a job. Not verified means no referral ask, no DM, no application, no folder, no reply that assumes the job exists. No posting found: say so, there is no lead.`, ""];
  if (hits.length > 1) { console.error(`Ambiguous: ${hits.map((c) => c.slug).join(", ")}`); process.exit(1); }
  // 1. rules
  out.push("", "## Rules from past experience");
  if (co && co.rules.length) for (const r of co.rules) out.push(`- [${r.kind}] ${r.text}`);
  else out.push("- None recorded.");
  const noDm = co && co.rules.some((r) => r.kind === "no-dm");
  // 2. past applications (read only, raw tracker lines)
  const re = new RegExp(`\\b${name.split(/[ (]/)[0].replace(/[^a-z0-9]/gi, "")}`, "i");
  const trk = fs.readFileSync(path.join(root, "applications/tracker.md"), "utf8").split("\n").filter((l) => l.startsWith("|") && re.test(l.split("|")[2] || ""));
  out.push("", "## Past applications (tracker)");
  if (trk.length) for (const l of trk) { const c = l.split("|").map((x) => x.trim()); out.push(`- ${c[1]} | ${c[2]} | status: ${c[8]}`); }
  else out.push("- None.");
  // 3. who can refer
  out.push("", "## Who can refer");
  if (noDm) out.push("- This company asked not to be DMed. Apply on its portal only.");
  else {
    const seen = new Set();
    const rows = [];
    for (const p of co ? co.contacts : []) {
      seen.add(p.name.toLowerCase());
      rows.push({ live: !DEAD.has(p.state), text: `${p.name}${p.role ? ", " + p.role : ""} (${p.relation || "contact"}) | ${p.state}${p.note ? " | " + p.note : ""}${p.profile ? " | " + p.profile : ""}` });
    }
    const key = name.split(/[ (]/)[0].toLowerCase();
    for (const p of loadReferrals()) {
      if (!p.company.toLowerCase().includes(key) || seen.has(p.name.toLowerCase())) continue;
      seen.add(p.name.toLowerCase());
      const alum = /your college/i.test(p.raw) && !/not your college/i.test(p.raw);
      rows.push({ live: !["closed", "dropped", "no-reply"].includes(p.state), text: `${p.name}, ${p.role}${alum ? " (your college alumnus)" : ""}${p.degree ? " " + p.degree + "°" : ""} | ${p.state}${p.url ? " | " + p.url : ""} | from referrals.md` });
    }
    rows.sort((a, b) => Number(b.live) - Number(a.live));
    if (!rows.length) out.push("- Nobody on file. Search the company's LinkedIn People page (your college alumni first), per the referral-route rule.");
    for (const r of rows) out.push(`- ${r.live ? "" : "(closed) "}${r.text}`);
  }
  // 4. sequence
  out.push("", "## Sequence");
  if (co && co.order_of_play.length) co.order_of_play.forEach((x, i) => out.push(`${i + 1}. ${x}`));
  else {
    out.push("No past data for this company, so the default applies:",
      "1. FIRST: verify-posting.mjs on the exact posting URL (proof it is live), then check batch, years and location fit",
      "2. Send the best contact one message with job ID, job link, your email and resume.pdf together",
      "3. If a referral is promised, wait for 'referred' before submitting, unless the posting closes within 24 hours",
      "4. Submit, then ask the other contacts (three to five people)",
      "5. Record what happened here (add-event, set-contact, add-rule)",
      `\nEvery earlier touch, in date order: node scripts/company-history.mjs show "${a}"`);
  }
  console.log(out.join("\n"));
}

const [cmd, a, b, c2, d] = process.argv.slice(2);
switch (cmd) {
  case "recorded": {
    // Exit 0 when something was recorded for this company today, else 1. Used by mark-processed as a reminder.
    const h = find(a);
    if (h.length === 1 && h[0].touched === today()) { console.log(`playbook: ${h[0].name} recorded today`); break; }
    console.log(`playbook: nothing recorded today for "${a}". Before closing or passing it, run add-event (what happened and why), and set-contact or add-rule if you learned who or what the company needs.`);
    process.exit(1);
  }
  case "brief":
    await brief(a);
    break;
  case "list":
    for (const c of db.companies) console.log(`${c.slug.padEnd(16)} ${c.rules.length} rules, ${c.contacts.length} contacts`);
    break;
  case "get":
    console.log(show(must(a)));
    break;
  case "rules": {
    const by = {};
    for (const c of db.companies) for (const r of c.rules) (by[r.kind] ||= []).push(`${c.name}: ${r.text}`);
    for (const [k, v] of Object.entries(by)) console.log(`\n[${k}]\n- ${v.join("\n- ")}`);
    break;
  }
  case "add-rule":
    touch(ensure(a)).rules.push({ kind: b, text: c2, since: today() });
    save();
    console.log("ok");
    break;
  case "add-contact":
    touch(ensure(a)).contacts.push({ name: b, role: "", relation: "", profile: "", state: "queued", note: c2 || "" });
    save();
    console.log("ok");
    break;
  case "set-contact": {
    const co = must(a);
    const p = co.contacts.find((x) => x.name.toLowerCase().includes(b.toLowerCase()));
    if (!p) { console.error(`No contact "${b}" at ${co.name}`); process.exit(1); }
    p.state = c2;
    touch(co);
    if (d) p.note = d;
    save();
    console.log("ok");
    break;
  }
  case "add-event":
    touch(ensure(a)).events.push({ date: today(), job: b, what: c2, source: d || "" });
    save();
    console.log("ok");
    break;
  case "render": {
    const md = [
      "# Company playbook (generated from company-playbook.json, do not edit by hand)",
      "",
      "Query: `node scripts/company-playbook.mjs get <company>`. Update with the same script.",
      "",
      ...db.companies.map(show).flatMap((s) => [s, ""]),
    ].join("\n");
    fs.writeFileSync(path.join(root, "profile/company-playbook.md"), md);
    console.log("rendered");
    break;
  }
  default:
    console.error("Commands: recorded <co> | brief <co> | list | get <co> | rules | add-rule | add-contact | set-contact | add-event | render");
    process.exit(cmd ? 1 : 0);
}
