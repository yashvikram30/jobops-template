#!/usr/bin/env node
/**
 * gig-lane: the gate and the ledger for /gig-outreach (the user, 2026-11-04).
 *
 *   node scripts/gig-lane.mjs status
 *   node scripts/gig-lane.mjs add --id ID --person "Name" --url PROFILE_URL --channel linkedin|x --company "Co" \
 *                                 --kind freelance|contract|paid-trial|advisory --region us|uk|eu|... --file path/to/message.txt [--followup-of ID]
 *   node scripts/gig-lane.mjs approve ID --via board|chat     # ONLY after the user said so, in chat or by a board command
 *   node scripts/gig-lane.mjs check ID                         # exit 0 = this exact message may be sent now, one time
 *   node scripts/gig-lane.mjs done ID sent|failed|blocked [--note "..."]
 *   node scripts/gig-lane.mjs revoke ID
 *
 * The lane is an alternate lane that really sends, so the gate lives in code, not in a prompt. `check` passes only if:
 * profile/gig-lane.yaml says enabled: true; the item has an approval whose hash matches the CURRENT target and text
 * (edit a word and it is void); the approval is inside the TTL; a session is live; the daily cap, spacing and
 * per-person touch rules hold; the text carries no em dash, banned word, Rust or number outside facts; and the target is a
 * real profile URL on an allowed channel. Nothing here sends anything: the session types the message in his Chrome only
 * after `check` exits 0, then calls `done`.
 */
import { existsSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { today } from "./lib/today.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CFG = join(ROOT, "profile/gig-lane.yaml");
const QUEUE = join(ROOT, "inbox/gig-queue.json");
const LEDGER = join(ROOT, "inbox/gig.md");
const SESSION = join(ROOT, "control/session.json");

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (n) => { const i = args.indexOf(`--${n}`); return i > -1 ? args[i + 1] : undefined; };
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const readJSON = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const save = (q) => writeFileSync(QUEUE, JSON.stringify(q, null, 2) + "\n");

/** Tiny reader for the flat yaml we ship: only what the gate needs. Anything unreadable falls to the safe value. */
function config() {
  const d = { enabled: false, channels: [], regions: [], dnt: [], max_sends_per_day: 0, min_minutes_between_sends: 60, approval_ttl_hours: 0, require_live_session: true,
    follow_up_after_days: 7, max_touches_per_person: 1, max_chars: { linkedin: 300, x: 300 } };
  if (!existsSync(CFG)) return d;
  const t = readFileSync(CFG, "utf8").split("\n").filter((l) => !/^\s*#/.test(l));
  const get = (k) => (t.find((l) => new RegExp(`^${k}:`).test(l)) || "").replace(/^[^:]+:\s*/, "").replace(/\s+#.*$/, "").trim();
  const num = (k, dflt) => { const v = Number(get(k)); return Number.isFinite(v) && get(k) !== "" ? v : dflt; };
  const lim = (k) => { const l = t.find((x) => new RegExp(`^\\s+${k}:`).test(x)); const v = l && Number(l.replace(/^[^:]+:\s*/, "").replace(/\s+#.*$/, "")); return Number.isFinite(v) && v > 0 ? v : 300; };
  return {
    enabled: get("enabled") === "true",
    channels: (get("channels").match(/\[(.*)\]/)?.[1] || "").split(",").map((s) => s.trim()).filter(Boolean),
    max_sends_per_day: num("max_sends_per_day", 0), min_minutes_between_sends: num("min_minutes_between_sends", 60),
    approval_ttl_hours: num("approval_ttl_hours", 0), require_live_session: get("require_live_session") !== "false",
    follow_up_after_days: num("follow_up_after_days", 7), max_touches_per_person: num("max_touches_per_person", 1),
    max_chars: { linkedin: lim("linkedin"), x: lim("x") },
    regions: (get("client_regions").match(/\[(.*)\]/)?.[1] || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    dnt: (get("do_not_target").match(/\[(.*)\]/)?.[1] || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
  };
}

const queue = () => readJSON(QUEUE, { items: [] });
const find = (q, id) => q.items.find((i) => i.id === id);
const textOf = (i) => (existsSync(join(ROOT, i.file)) ? readFileSync(join(ROOT, i.file), "utf8").trim() : null);
const bind = (i, text) => sha(`${i.channel}|${i.url.replace(/\/+$/, "").toLowerCase()}|${text}`);
const live = () => { const s = readJSON(SESSION, null); return s?.beat ? (Date.now() - new Date(s.beat).getTime()) / 1000 : Infinity; };

const startingPrice = () => {
  try { const t = readFileSync(join(ROOT, "profile/facts.yaml"), "utf8"); const m = t.match(/^gig:\n(?:[ \t]+.*\n)*?[ \t]+starting_price_usd:\s*(\d+)/m); return m ? Number(m[1]) : 0; } catch { return 0; }
};
const BANNED = /\b(leverage|passionate|thrilled|seamless|align perfectly|proven track record|extensive experience|proficient|kindly)\b/i;
function textProblems(text, i) {
  const p = [];
  if (/—/.test(text)) p.push("contains an em dash");
  if (BANNED.test(text)) p.push("contains a banned word");
  if (/\brust\b|\banchor\b/i.test(text)) p.push("names Rust or Anchor");
  if (/\bmaintain(?:s|er|ed)?\b.*Example Project|Example Project.*\bmaintain/i.test(text)) p.push("says Example Project is maintained");
  const allowed = startingPrice();
  const amounts = [...text.matchAll(/[₹$€£]\s?([\d,]+(?:\.\d+)?)|\b([\d,]+)\s?(?:usd|inr|eur|dollars)\b/gi)].map((m) => Number((m[1] || m[2]).replace(/,/g, "")));
  if (amounts.some((n) => n !== allowed)) p.push(`states a price other than the rate card ($${allowed || "none set"} starting price in facts.yaml)`);
  if (/\b\d+\s?(?:lpa|\/hr|per hour|an hour|hourly|rupees)\b|\bhourly rate\b/i.test(text)) p.push("states an hourly or salary rate; only the starting price is allowed");
  if (/\bbeginner\b|\bnovice\b|\bjust starting\b/i.test(text)) p.push("calls him a beginner; sell the work, not the level");
  if (/\b\d{2,}\s?%/.test(text)) p.push("quotes a percentage; only numbers in facts.yaml are allowed");
  if (/(\[.*?\]|TODO|PLACEHOLDER|XXX)/.test(text)) p.push("has an unfilled placeholder");
  const max = (config().max_chars[i.channel]) || 300;
  if (text.length > max) p.push(`is ${text.length} chars, limit ${max}`);
  return p;
}
const urlOk = (i) => (i.channel === "linkedin" ? /^https:\/\/(www\.)?linkedin\.com\/in\/[^/?#\s]+/i.test(i.url) : i.channel === "x" ? /^https:\/\/(www\.)?x\.com\/[A-Za-z0-9_]{1,15}\/?$/i.test(i.url) : false);

function sentLog() {
  return (existsSync(LEDGER) ? readFileSync(LEDGER, "utf8") : "").split("\n").filter((l) => /^\|.*\| sent \|/.test(l));
}

function status() {
  const c = config(), q = queue();
  const sentToday = q.items.flatMap((i) => i.sends || []).filter((s) => s.date === today()).length;
  console.log(`gig lane: ${c.enabled ? "ENABLED" : "OFF (dry: nothing can be sent)"} | channels ${c.channels.join(",") || "none"} | cap ${c.max_sends_per_day}/day, sent today ${sentToday}`);
  console.log(`session heartbeat: ${Number.isFinite(live()) ? Math.round(live()) + "s ago" : "none"}${c.require_live_session ? " (required, must be under 30s)" : ""}`);
  for (const i of q.items) console.log(`  ${i.id.padEnd(22)} ${i.state.padEnd(9)} ${i.channel.padEnd(8)} ${i.person} @ ${i.company} | ${i.kind}${i.approval ? ` | approved ${i.approval.at}` : ""}`);
  if (!q.items.length) console.log("  (queue empty)");
}

function add() {
  const id = flag("id"), file = flag("file");
  const need = { id, person: flag("person"), url: flag("url"), channel: flag("channel"), company: flag("company"), kind: flag("kind"), region: (flag("region") || "").toLowerCase(), file };
  const miss = Object.entries(need).filter(([, v]) => !v).map(([k]) => k);
  if (miss.length) { console.error(`missing --${miss.join(", --")}`); process.exit(2); }
  const q = queue();
  if (find(q, id)) { console.error(`id ${id} exists`); process.exit(2); }
  if (!existsSync(join(ROOT, file))) { console.error(`${file} not found (path from repo root)`); process.exit(2); }
  const item = { ...need, followupOf: flag("followup-of") || null, state: "proposed", created: today(), approval: null, sends: [] };
  if (!urlOk(item)) { console.error("url is not a profile URL for that channel (linkedin.com/in/... or x.com/handle)"); process.exit(2); }
  const cf = config();
  if (cf.dnt.includes(item.person.toLowerCase())) { console.error(`${item.person} is on the do_not_target list`); process.exit(2); }
  if (!cf.regions.includes(item.region)) { console.error(`--region ${item.region} is not a client region the lane targets (${cf.regions.join(", ")}); India clients are out of scope`); process.exit(2); }
  const probs = textProblems(textOf(item) || "", item);
  q.items.push(item); save(q);
  if (!existsSync(LEDGER)) writeFileSync(LEDGER, "# Gig lane ledger (profile/gig-lane.yaml, /gig-outreach)\n\n| id | person | company | channel | kind | state | date | note |\n|----|--------|---------|---------|------|-------|------|------|\n");
  appendFileSync(LEDGER, `| ${id} | ${item.person} | ${item.company} | ${item.channel} | ${item.kind} | proposed | ${today()} | ${probs.length ? "FIX: " + probs.join("; ") : "text ok"} |\n`);
  console.log(`proposed ${id}${probs.length ? ", text problems: " + probs.join("; ") : ""}. Not sent. Waiting for his approval.`);
}

function approve() {
  const id = args[1], via = flag("via");
  if (!["board", "chat"].includes(via)) { console.error("--via board|chat is required: an approval comes only from him"); process.exit(2); }
  const q = queue(), i = find(q, id);
  if (!i) { console.error("no such id"); process.exit(2); }
  const t = textOf(i); if (!t) { console.error("message file missing"); process.exit(2); }
  i.approval = { at: new Date().toISOString(), via, hash: bind(i, t) }; i.state = "approved"; save(q);
  console.log(`approved ${id} for exactly this target and text (hash ${i.approval.hash}). One send. Void after edits or ${config().approval_ttl_hours}h.`);
}

function check() {
  const c = config(), q = queue(), i = find(q, args[1]), why = [];
  if (!i) { console.error("no such id"); process.exit(1); }
  if (!c.enabled) why.push("profile/gig-lane.yaml is not enabled: true");
  if (!c.channels.includes(i.channel)) why.push(`channel ${i.channel} is not enabled`);
  if (!urlOk(i)) why.push("target is not a valid profile URL");
  if (c.dnt.includes((i.person || "").toLowerCase())) why.push("person is on the do_not_target list");
  if (!c.regions.includes(i.region)) why.push(`client region "${i.region}" is not one the lane targets (US or abroad only)`);
  const t = textOf(i);
  if (!t) why.push("message file missing"); else textProblems(t, i).forEach((x) => why.push(`text ${x}`));
  if (!i.approval) why.push("no approval from the user");
  else {
    if (t && i.approval.hash !== bind(i, t)) why.push("approval does not match the current target and text (edited after approval)");
    if ((Date.now() - new Date(i.approval.at).getTime()) / 36e5 > c.approval_ttl_hours) why.push(`approval older than ${c.approval_ttl_hours}h`);
  }
  if (i.state === "sent") why.push("already sent: one approval is one send");
  if (c.require_live_session && !(live() < 30)) why.push("no live session heartbeat under 30s (run /go-live)");
  const all = q.items.flatMap((x) => (x.sends || []).map((s) => ({ ...s, person: x.person, url: x.url })));
  const todays = all.filter((s) => s.date === today());
  if (todays.length >= c.max_sends_per_day) why.push(`daily cap ${c.max_sends_per_day} reached`);
  const last = all.map((s) => new Date(s.at).getTime()).sort((a, b) => b - a)[0];
  if (last && (Date.now() - last) / 6e4 < c.min_minutes_between_sends) why.push(`less than ${c.min_minutes_between_sends} minutes since the last send`);
  const prior = all.filter((s) => s.url.toLowerCase() === i.url.toLowerCase());
  if (prior.length >= c.max_touches_per_person) why.push(`already touched ${prior.length} time(s)`);
  if (prior.length && !i.followupOf) why.push("this person was already contacted; a second message must be a follow-up (--followup-of)");
  if (prior.length && (Date.now() - new Date(prior[prior.length - 1].at).getTime()) / 864e5 < c.follow_up_after_days) why.push(`follow-up not before ${c.follow_up_after_days} days`);
  if (why.length) { console.log(`BLOCKED ${i.id}:\n  - ${why.join("\n  - ")}`); process.exit(1); }
  console.log(`OK ${i.id}: send exactly the text in ${i.file} to ${i.url}, then run: node scripts/gig-lane.mjs done ${i.id} sent`);
}

function done() {
  const id = args[1], res = args[2], q = queue(), i = find(q, id);
  if (!i || !["sent", "failed", "blocked"].includes(res)) { console.error("usage: done ID sent|failed|blocked [--note]"); process.exit(2); }
  if (res === "sent") { i.sends.push({ date: today(), at: new Date().toISOString() }); i.state = "sent"; } else i.state = res;
  i.approval = null; save(q);   // one approval is one send, whatever the outcome
  appendFileSync(LEDGER, `| ${id} | ${i.person} | ${i.company} | ${i.channel} | ${i.kind} | ${res} | ${today()} | ${flag("note") || ""} |\n`);
  console.log(`${id}: ${res}. Approval cleared.${res !== "sent" ? " A failure stops the lane: do not retry, report it." : ""}`);
}

function revoke() {
  const q = queue(), i = find(q, args[1]); if (!i) process.exit(2);
  i.approval = null; if (i.state === "approved") i.state = "proposed"; save(q); console.log(`${i.id}: approval revoked`);
}

({ status, add, approve, check, done, revoke }[cmd] || (() => { console.log("usage: status | add | approve ID --via board|chat | check ID | done ID sent|failed|blocked | revoke ID"); process.exit(2); }))();
