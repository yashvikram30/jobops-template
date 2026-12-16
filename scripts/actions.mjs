#!/usr/bin/env node
/**
 * actions — the do-this-now board.
 *
 * `dashboard.mjs` answers "what is the state of the pipeline". This answers the only other
 * question that matters at the start of a session: **what do I, the original author, actually have to do,
 * in what order, and where is the link.**
 *
 * It exists because prose stopped working. `inbox/handoff.md`, `leads.md` and `signals.md` grew
 * past the point where the new rows are findable inside the old ones, so the honest failure mode
 * became: skim, recognise nothing, assume nothing is new, close the file. A checkbox cannot be
 * skimmed past, and a link cannot be "I'll find it later".
 *
 *   node scripts/actions.mjs            # serve on :7777 and open it
 *   node scripts/actions.mjs --port N   # different port
 *   node scripts/actions.mjs --no-open  # don't launch a browser
 *
 * Session-side CLI (used by the /go-live skill, not by hand):
 *   node scripts/actions.mjs live [--note "..."]   register this session as the listener
 *   node scripts/actions.mjs offline               deregister
 *   node scripts/actions.mjs next [--json]         pending commands
 *   node scripts/actions.mjs claim <id>            mark one running
 *   node scripts/actions.mjs done <id> [--result "..."] [--failed]
 *   node scripts/actions.mjs status
 *
 * Four ways a card writes back, which is the whole point:
 *   checkboxes  ticking every step fires `onDone` — mark-processed, or a surgical tracker
 *               status/follow-up rewrite (two cells by index, notes prose untouched).
 *   buttons     server-side actions the browser cannot do itself: reveal a folder in Finder,
 *               open a draft, run a command. Defined per card in `inbox/actions.json`.
 *   Work it     with a session live, the press lands on that session's event stream in ~2s and
 *               it starts working. With none live, it falls back to queueing in
 *               `inbox/intents.json` for the next session start.
 *   Ask         free text straight into the live session, global or per card.
 *
 * **The live half is the thing this board lacked for its whole life.** A node server has no
 * channel into a running Claude session, which is why "Work it" could only ever say "queued —
 * picked up next session". The session opens the channel from its side: `/go-live` arms a
 * Monitor over `scripts/watch-queue.mjs`, and from then on a button press is a line on that
 * session's event stream. The heartbeat that watcher writes is what the LIVE pill reads, so a
 * dead session greys every Claude-backed control within 30s with nothing to clean up. Ported
 * from hack-ops' command centre, where the mechanism was proven first.
 *
 * The server binds to 127.0.0.1 only and refuses to open any path outside the repo.
 */
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFile, execSync } from "node:child_process";
import { readRuns, groupByRun } from "./lib/run-log.mjs";
import { loadReferrals, referralCounts, REF_GROUPS, nextDay } from "./lib/referrals.mjs";
import { buildWorkNow, renderWorkNow } from "./lib/worknow.mjs";
import { daysBetween, today as localDate } from "./lib/today.mjs";
import { buildAnalytics, renderAnalytics } from "./analytics.mjs";
import { moveJob as txMove, undoMove as txUndo } from "./lib/transitions.mjs";
import { loadState, loadTracker, loadLeads, applicationCounts, canon, folderComplete, APPLIED_STATUSES, STATUSES, ROOT, TODAY } from "./lib/state.mjs";

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i === -1 ? d : argv[i + 1]; };
const PORT = Number(flag("port", 7777));
const QUEUE = join(ROOT, "inbox/actions.json");
const STATE = join(ROOT, "inbox/.actions-state.json");
const INTENTS = join(ROOT, "inbox/intents.json");
const CTRL_DIR = join(ROOT, "control");
const CQUEUE = join(CTRL_DIR, "queue.json");
const SESSION = join(CTRL_DIR, "session.json");

/** A session counts as listening only while its heartbeat is fresh. The watcher beats every 2s. */
const BEAT_STALE_MS = 30_000;
/** How long a card stays in the "New leads" section after the board first saw it. */
const FRESH_DAYS = 3;
/**
 * How long a `running` command is trusted with no live session before it's declared abandoned.
 * Found 2026-08-24: a session claimed 22 "Work it" commands, then died without ever calling
 * `done`, and every one of them sat rendering "Claude is on it…" for 9+ hours with nothing
 * actually happening — there was no expiry, so a dead claim looked identical to a live one.
 * A generous grace period, not a tight one: a real fork can legitimately run long.
 */
const RUNNING_STALE_MS = 20 * 60_000;

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const readJSON = (p, d) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return d; } };
const gradeRank = { A: 0, B: 1, C: 2, D: 3, F: 4, "?": 5 };

// ---------------------------------------------------------------------------
// The live-session bridge
// ---------------------------------------------------------------------------
// Everything Claude-backed on this board is gated on one question: is a session listening
// right now. The answer is never taken on trust — it is the age of a heartbeat that a process
// owned by that session writes every two seconds. A session that dies stops beating, and the
// board notices without anyone telling it.
const ensureCtrl = () => { if (!existsSync(CTRL_DIR)) mkdirSync(CTRL_DIR, { recursive: true }); };
const writeJSON = (p, o) => { ensureCtrl(); writeFileSync(p, JSON.stringify(o, null, 2) + "\n"); };
/**
 * Read the live-session command queue, and reclaim any `running` command that no live session
 * can ever finish. A claim with no live heartbeat behind it for RUNNING_STALE_MS is not "in
 * progress" — the session that owned it is gone — so it is flipped to `failed` with a reason,
 * exactly like a real failure, rather than left to render "Claude is on it" forever. Only
 * touches commands when no session is currently live, so a genuinely long-running task under an
 * active session is never pre-empted.
 */
const loadCQueue = () => {
  const q = readJSON(CQUEUE, { commands: [] });
  q.commands ||= [];
  let dirty = false;
  if (!session().live) {
    for (const c of q.commands) {
      if (c.status !== "running") continue;
      const age = Date.now() - new Date(c.claimed || c.queued || 0);
      if (age > RUNNING_STALE_MS) {
        c.status = "failed";
        c.result = `no session finished this — claimed ${Math.round(age / 60000)}min ago, no live session since`;
        c.finished = new Date().toISOString();
        dirty = true;
      }
    }
    if (dirty) writeJSON(CQUEUE, q);
  }
  return q;
};

function session() {
  const s = readJSON(SESSION, null);
  if (!s) return { live: false, reason: "no session has gone live" };
  const age = Date.now() - new Date(s.beat || s.started || 0);
  if (age > BEAT_STALE_MS) {
    return {
      live: false, stale: true, age: Math.round(age / 1000), started: s.started, note: s.note,
      reason: `last heartbeat ${Math.round(age / 1000)}s ago — the session ended or stopped listening`,
    };
  }
  return { live: true, ...s, age: Math.round(age / 1000) };
}

/** Queue one command for the live session. Refused outright when nothing is listening, because
 *  a button that silently does nothing is the failure this whole mechanism exists to remove. */
function dispatch({ cmd, args = "", label = "", slug = "", cardId = "", question = "" }) {
  const sess = session();
  if (!sess.live) return { ok: false, reason: sess.reason };
  const q = loadCQueue();
  const id = Math.random().toString(36).slice(2, 14);
  q.commands.push({
    id, cmd, args, label: label || cmd, slug, cardId, q: question,
    origin: "board", status: "pending", queued: new Date().toISOString(),
  });
  writeJSON(CQUEUE, q);
  return { ok: true, id };
}


// ---------------------------------------------------------------------------
// Queue: hand-written items from the skills + derived items from state
// ---------------------------------------------------------------------------

/**
 * Read applications/{slug}/outreach.md into copy-ready emails. The file is the source of truth and
 * is never rewritten; this only parses what skills already write: a "## N. Title" heading, a
 * "**Subject:**" line, then the body up to a "(note)" line, a rule, or the next heading. Sections
 * with no subject (the "Notes for the user" block) are skipped, so only real messages appear.
 */
function readOutreach(slug) {
  const file = join(ROOT, "applications", slug, "outreach.md");
  if (!existsSync(file)) return [];
  const blocks = [];
  for (const sec of readFileSync(file, "utf8").split(/^## /m).slice(1)) {
    const nl = sec.indexOf("\n");
    const title = sec.slice(0, nl).replace(/^\d+\.\s*/, "").trim();
    const rest = sec.slice(nl + 1);
    const m = rest.match(/^\**Subject:\**[ \t]*(.+)\n/m);
    if (!m) continue;
    const body = rest.slice(m.index + m[0].length).split(/\n\(|\n---/)[0].trim();
    if (body) blocks.push({ title, subject: m[1].trim(), body });
  }
  return blocks;
}

/**
 * Read applications/{slug}/creative-brief.md (the cold segment's creative piece) into a structure the card
 * can draw: the format, why it fits, the package (each item marked built when a file it names exists), the
 * timed script table, the handwritten lines and the before-you-send checks. The file is the source of truth
 * and is never rewritten. Skills write it in the shape documented in .claude/skills/cold-outreach/SKILL.md.
 */
function readCreative(slug) {
  const dir = join(ROOT, "applications", slug), file = join(dir, "creative-brief.md");
  if (!slug || !existsSync(file)) return null;
  const t = readFileSync(file, "utf8"), strip = (x) => String(x || "").replace(/\*\*/g, "").replace(/`/g, "").trim();
  const sec = (re) => { const m = t.match(re); if (!m) return ""; const rest = t.slice(m.index + m[0].length); const e = rest.search(/^## /m); return e === -1 ? rest : rest.slice(0, e); };
  const format = strip((t.match(/^\*\*Format:\*\*\s*(.+)$/m) || [])[1]);
  const why = strip((t.match(/^\*\*Why[^*\n]*\*\*\s*(.+)$/m) || [])[1]);
  const pkgText = (t.match(/\*\*The package[^\n]*\n([\s\S]*?)(?=\n## |\n\*\*[A-Z])/) || [])[1] || "";
  const files = existsSync(dir) ? readdirSync(dir) : [];
  const pkg = [...pkgText.matchAll(/^\d+\.\s+(.+)$/gm)].map((m) => {
    const named = [...m[1].matchAll(/`([^`]+\.[a-z0-9]+)`/g)].map((x) => x[1]);
    return { text: strip(m[1]).replace(/`/g, ""), built: named.length ? named.every((f) => files.includes(f)) : false };
  });
  const sc = sec(/^## [^\n]*script[^\n]*\n/im);
  const script = sc.split("\n").filter((l) => /^\|/.test(l) && !/^\|\s*-/.test(l) && !/^\|\s*Time\s*\|/i.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => strip(c)));
  const scriptTitle = strip((t.match(/^## ([^\n]*script[^\n]*)$/im) || [])[1]);
  const recording = strip((sc.match(/^\*\*Recording:\*\*\s*(.+)$/m) || [])[1]);
  const hw = sec(/^## Handwritten[^\n]*\n/im);
  const hand = hw.split("\n").filter((l) => /^>/.test(l)).map((l) => l.replace(/^>\s?/, "")).join("\n").trim();
  const before = [...sec(/^## Before you send[^\n]*\n/im).matchAll(/^- (.+)$/gm)].map((m) => strip(m[1]));
  const out = existsSync(join(dir, "outreach.md")) ? readFileSync(join(dir, "outreach.md"), "utf8") : "";
  return {
    slug, format, why, pkg, script, scriptTitle, recording, hand, before,
    preview: files.includes("onepager.png") ? "onepager.png" : files.find((f) => /\.(png|jpe?g|gif)$/i.test(f)) || "",
    pdf: files.includes("onepager.pdf") ? "onepager.pdf" : "",
    linkPending: /\[VIDEO LINK\]/.test(out),
  };
}

/**
 * `inbox/card-meta.json`: the only place anything a card cannot derive is written down. Keyed by
 * company name, merged onto EVERY card for that company, derived or hand-written, so nobody (not the user,
 * not a skill) hand-writes a card in actions.json for a draft any more. Fields, all optional:
 *   doubt     one or two sentences: a contradiction or likely wall; sends the card to "Needs a check"
 *   deadline  ISO 8601 (also read automatically from "closes YYYY-MM-DD" in the lead row)
 *   tags      extra labels          sub  one-line summary override
 *   copyText  a block to copy (a "why us" answer, a form note)
 *   buttons   [{label, action, target}] appended to the card's own links
 *   note      appended to the card's background
 * Why a file and not code: the discrepancy a human or a skill noticed has to live next to the data
 * and be backed up with it, and it has to apply whichever store the card came from.
 */
const CARD_META = join(ROOT, "inbox/card-meta.json");
function readCardMeta() {
  const raw = readJSON(CARD_META, {});
  const out = new Map();
  for (const [name, v] of Object.entries(raw)) if (!name.startsWith("_")) out.set(canon(name), v);
  return out;
}
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
/** The address an application goes to: the one in the folder's own outreach.md intro. */
function outreachTo(slug) {
  const f = join(ROOT, "applications", slug, "outreach.md");
  if (!existsSync(f)) return "";
  return (readFileSync(f, "utf8").split(/\n## /)[0].match(EMAIL_RE) || [])[0] || "";
}

/** Buttons for a drafted-and-waiting card: folder, posting, HN thread, prefilled Gmail compose. */
function holdButtons(c) {
  const slug = c.folder?.slug || c.key;
  const btns = [{ label: "Reveal folder", action: "reveal", target: `applications/${slug}` }];
  // pack.json's apply_url is the link a worked folder must carry (pack-check enforces it), so a
  // card whose folder name does not join its lead (a slug-named folder) still has the posting.
  let packUrl = "";
  try { packUrl = JSON.parse(readFileSync(join(ROOT, "applications", slug, "pack.json"), "utf8")).apply_url || ""; } catch {}
  const urls = [...new Set([c.link, packUrl, ...(c.links || []), c.hnId && `https://news.ycombinator.com/item?id=${c.hnId}`].filter(Boolean))];
  for (const u of urls) {
    btns.push({ label: u.includes("ycombinator.com") ? "HN thread" : urls.length > 1 && u === urls[0] ? "The posting" : "Careers page", action: "open", target: u });
  }
  const to = ((c.channel || "").match(EMAIL_RE) || [])[0] || outreachTo(slug);
  const first = readOutreach(slug)[0];
  if (to && first) btns.push(gmailButton(to, first));
  return btns;
}

/** One prefilled Gmail compose window. It only opens a draft: nothing is sent from the board. */
const GMAIL_COMPOSE = "https://mail.google.com/mail/?view=cm&fs=1";
function gmailButton(to, block) {
  return { label: `Open in Gmail (to ${to})`, action: "open",
    target: `${GMAIL_COMPOSE}&to=${encodeURIComponent(to)}&su=${encodeURIComponent(block.subject)}&body=${encodeURIComponent(block.body)}` };
}

const STATUSES_RANK = Object.fromEntries(Object.entries(STATUSES).map(([k, v]) => [k, v.rank]));
const canonSlug = (i, c) => ((i.buttons || []).find((b) => b.action === "reveal" && /^applications\//.test(b.target || ""))?.target || "").replace(/^applications\//, "") || c.folder?.slug || c.key;

function buildItems() {
  const done0 = readJSON(STATE, { complete: {} });
  const queue = readJSON(QUEUE, { items: [] });
  const items = (queue.items || []).map((i) => ({ ...i }));
  // subkind is the fine-grained filter bucket for action-kind cards: a hand-written card
  // that didn't set one gets inferred from its id prefix, so every card is filterable.
  for (const i of items) {
    if (i.kind === "action" && !i.subkind) {
      i.subkind = i.id?.startsWith("followup-") ? "followup"
        : i.id?.startsWith("ready-") ? "ready"
        : i.id?.startsWith("hold-") ? "hold" : "other";
    }
  }
  const seen = new Set(items.map((i) => (i.company || "").toLowerCase()));
  const st = loadState();
  const today = TODAY();

  // Overdue follow-ups are never hand-written: they fall out of the clock. `sent` going silent
  // means touch 2 is owed; `followed-up` going silent again means touch 2 already happened and
  // the two-touch-max rule (CLAUDE.md step 8) says close it, not send a third message — these
  // used to render as the same generic "Follow up" card, which is why a company that had
  // already had its second touch kept generating what looked like a request for a third.
  for (const c of st.companies.values()) {
    if (!c.overdue || seen.has(c.display.toLowerCase())) continue;
    const days = c.followUp ? Math.round((new Date(today) - new Date(c.followUp)) / 86400000) : 0;
    const secondSilence = c.status === "followed-up";
    // The follow-up text comes from the same outreach.md section the application email does, and
    // renders in the same To / Subject / Email widget, so every follow-up card looks alike.
    const slug = c.folder?.slug || c.key;
    const fuBlocks = secondSilence ? [] : readOutreach(slug).filter((b) => /follow[- ]?up/i.test(b.title));
    const fuTo = ((c.channel || "").match(EMAIL_RE) || [])[0] || outreachTo(slug);
    const fuGmail = fuTo && fuBlocks[0]
      ? [{ label: `Open in Gmail (to ${fuTo})`, action: "open",
          target: `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(fuTo)}&su=${encodeURIComponent(fuBlocks[0].subject)}&body=${encodeURIComponent(fuBlocks[0].body)}` }]
      : [];
    items.push({
      id: `followup-${c.key}`, kind: "action", subkind: "followup", company: c.display, grade: c.grade,
      title: secondSilence
        ? `Mark ghosted — silent since the follow-up (${days > 0 ? `${days}d` : "today"})`
        : `Follow up — ${days > 0 ? `${days}d overdue` : "due today"}`,
      sub: `${c.status} since ${c.since || "?"}${c.role ? ` · ${c.role}` : ""}`,
      buttons: secondSilence
        ? [{ label: "Reveal folder", action: "reveal", target: `applications/${c.folder?.slug || c.key}` }]
        : [
            ...fuGmail,
            { label: fuBlocks.length ? "Find the original email" : "Open Gmail drafts", action: "open",
              target: fuBlocks.length && fuTo ? `https://mail.google.com/mail/u/3/#search/to%3A${encodeURIComponent(fuTo)}` : `https://mail.google.com/mail/u/3/#search/in%3Adrafts+${encodeURIComponent(c.display)}` },
            { label: "Reveal folder", action: "reveal", target: `applications/${slug}` },
          ],
      mail: fuBlocks.length ? { to: fuTo, blocks: fuBlocks } : undefined,
      steps: secondSilence
        ? ["Two touches are already out with no reply — confirm, then mark ghosted"]
        : fuBlocks.length
          ? ["Read and edit the follow-up below (reply on the original thread)", "Send it"]
          : ["Read the drafted follow-up", "Send it"],
      background: c.notes || "",
      onDone: secondSilence
        ? { tracker: { company: c.display, status: "ghosted", followUp: "none" } }
        : { tracker: { company: c.display, status: "followed-up", followUp: "+7d" } },
      workable: true,
      workNote: secondSilence
        ? "verify no reply came in (check the live thread, not just the draft), then mark ghosted — two touches max, this is not a third message"
        : "ask Claude to write the follow-up if there is no draft yet, and confirm it was actually sent (not just typed into an open LinkedIn/X thread) before marking followed-up",
    });
  }

  // Folders that are complete but never went out — the work is done, the send is not.
  // A folder-only company (finished work, no tracker row) is just as much "drafted, waiting" as a
  // tracker row saying drafted; `c.status` derives to "sent" for it (CLAUDE.md step 7), which used to
  // hide it from the board entirely and forced a hand-written card.
  const folderOnly = (c) => !c.tracker?.length && c.folder && folderComplete(c.folder) && c.group !== "closed" && !c.leads?.some((l) => ["x", "d"].includes(l.box));
  for (const c of st.companies.values()) {
    if (!(c.group === "hold" || folderOnly(c)) || seen.has(c.display.toLowerCase())) continue;
    items.push({
      id: `hold-${c.key}`, kind: "action", subkind: "hold", company: c.display, grade: c.grade,
      since: c.since || null, waitDays: c.daysSince ?? null,
      title: "Drafted and waiting on you",
      sub: c.role || "", background: c.notes || "",
      // The card has to carry everything needed to finish the application: the posting, the
      // HN thread it came from, and, for an email apply, a prefilled Gmail compose window.
      // Compose only opens a window: it never sends, so it stays inside "a button never
      // authorises an outward action".
      buttons: holdButtons(c),
      mail: { to: ((c.channel || "").match(EMAIL_RE) || [])[0] || outreachTo(c.folder?.slug || c.key), blocks: readOutreach(c.folder?.slug || c.key) },
      steps: ["Review what's in the folder", "Send / submit it"],
      // Ticking "Send / submit it" is the user saying it went out, so the tracker has to say so too. This
      // used to write leads.md only, which left the tracker at "drafted" with no follow-up clock: the
      // application was done and nothing would ever chase it. `runOnDone` runs both writes, and
      // `snapshotForUndo` covers both, so an accidental tick is still reversible.
      onDone: { markProcessed: "done", slug: c.display, tracker: { company: c.display, status: "sent", followUp: "+7d" } },
      workable: true,
    });
  }

  // Undecided leads graded C or below. Scouts only write cards for A/B (a deliberate rule: thirty
  // low-grade cards once buried the new ones), so these existed only in leads.md and were invisible
  // on the board. They now get a card built straight from the lead row, in their own tab, so the
  // pile can be seen and passed on without touching what the A/B tabs show.
  const haveCard = new Set(items.map((i) => String(i.company || "").toLowerCase()));
  for (const c of st.companies.values()) {
    if (c.status !== "lead" || haveCard.has(c.display.toLowerCase())) continue;
    const ld = (c.leads || [])[0];
    if (!ld || !/^[A-F]$/i.test(String(ld.grade || c.grade || ""))) continue;
    // A and B leads get a derived card too when no scout-written card exists for the company (the user, 2026-11-02):
    // WhatsApp-pasted B leads were in leads.md and never on the board.
    const isAB = /^[AB]$/i.test(String(ld.grade || c.grade || ""));
    const urls = [...new Set([c.link, ...(c.links || []), c.hnId && `https://news.ycombinator.com/item?id=${c.hnId}`].filter(Boolean))];
    items.push({
      id: `lead-${c.key}`, kind: "lead", company: c.display, grade: ld.grade || c.grade,
      title: `${c.display}: ${c.role || "role not recorded"}`,
      sub: String(c.why || "").slice(0, 220),
      buttons: urls.map((u, n) => ({ label: u.includes("ycombinator.com") ? "HN thread" : n === 0 ? "The posting" : "Link", action: "open", target: u })),
      steps: isAB ? ["Open the posting and confirm it is live and the seat fits", "Decide: press Work it, or pass"] : ["Passing on this one"],
      background: `${c.why || ""}\n\nThis card is built from inbox/leads.md because no scout wrote one for it. Say "work ${c.display}" in chat, or press Work it, to run the pipeline on it. The one step on this card is the decision to drop it.`,
      onDone: { markProcessed: "skip", slug: c.display },
    });
  }

  // Any card for a company with drafted email text shows that email, whoever wrote the card.
  // Hand-written cards (ready-*, one-off actions) used to carry the Gmail button only, so the
  // text could not be read or copied from the board. The folder is found from the card's own
  // "Reveal folder" button, then the state join, then the company name; the recipient is the
  // first address in the intro of outreach.md. A follow-up block is left out of a not-yet-sent
  // card: it belongs to the later touch and has its own card.
  const slugOf = (i) => {
    const rv = (i.buttons || []).find((b) => b.action === "reveal" && /^applications\//.test(b.target || ""));
    if (rv) return rv.target.replace(/^applications\//, "").replace(/\/$/, "");
    const c = [...st.companies.values()].find((x) => x.display.toLowerCase() === String(i.company || "").toLowerCase());
    return c?.folder?.slug || c?.key || String(i.company || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  };
  for (const i of items) {
    if (i.mail || !i.company || i.kind === "signal" || i.kind === "network") continue;
    const slug = slugOf(i);
    const file = join(ROOT, "applications", slug, "outreach.md");
    if (!slug || !existsSync(file)) continue;
    const blocks = readOutreach(slug).filter((b) => i.subkind === "followup" || !/follow[- ]?up/i.test(b.title));
    if (!blocks.length) continue;
    const intro = readFileSync(file, "utf8").split(/\n## /)[0];
    i.mail = { to: (intro.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [])[0] || "", blocks };
  }

  // A C-or-below lead that has been worked into a draft belongs with the drafts, not in the pile of
  // undecided leads. Drop its lead card when the same company has a ready or hold card.
  const drafted = new Set(items.filter((i) => i.subkind === "hold" || i.subkind === "ready").map((i) => String(i.company || "").toLowerCase()));
  for (let n = items.length - 1; n >= 0; n--) {
    const i = items[n];
    if (i.kind === "lead" && !i.doubt && /^[CDF]/i.test(String(i.grade || "")) && drafted.has(String(i.company || "").toLowerCase())) items.splice(n, 1);
  }
  // An A or B lead that has been worked into a finished folder (tracker says drafted, or the folder is
  // complete with no row) and has no doubt on it is a draft too, not an undecided lead (the user,
  // 2026-10-12). It keeps its lead card, since the card carries the posting links, but sectionOf
  // files it under Drafts. A doubt (a wall, a likely knockout) keeps it out, in Needs a check.
  const draftedCo = new Set();
  for (const c of st.companies.values()) {
    if (c.group === "hold" || folderOnly(c)) draftedCo.add(String(c.display || "").toLowerCase());
  }
  // A folder named differently from its lead (a slug such as google-cloud-ai-engineer against the lead
  // "Google (Cloud AI Engineer, English)") never joins by name, so its lead card sat in New leads after the
  // work was done (the user, 2026-10-30). pack.json's lead_company names the lead; pack-check requires it.
  for (const slug of existsSync(join(ROOT, "applications")) ? readdirSync(join(ROOT, "applications")) : []) {
    try {
      const d = join(ROOT, "applications", slug);
      if (!existsSync(join(d, "your_name_resume.pdf")) && !existsSync(join(d, "resume.pdf"))) continue;
      const lc = JSON.parse(readFileSync(join(d, "pack.json"), "utf8")).lead_company;
      if (lc) draftedCo.add(String(lc).toLowerCase());
    } catch {}
  }
  // One job, one draft card (the user, 2026-11-02). A folder-named hold card ("hold-magicabackendintern") duplicates
  // the lead card of the same job, found through pack.json's lead_company, so it is dropped when that lead card
  // is on the board; and it is dropped when that lead is already decided ([x] or [d]), since the job has left Drafts.
  {
    const leadNames = new Set(items.filter((x) => x.kind === "lead").map((x) => String(x.company || "").toLowerCase()));
    for (let n = items.length - 1; n >= 0; n--) {
      const h = items[n];
      if (h.subkind !== "hold") continue;
      const slug = String(h.id || "").replace(/^hold-/, "");
      const dir = readdirSync(join(ROOT, "applications")).find((d) => d.replace(/[^a-z0-9]/gi, "").toLowerCase() === slug);
      let lc = "";
      try { lc = String(JSON.parse(readFileSync(join(ROOT, "applications", dir, "pack.json"), "utf8")).lead_company || ""); } catch {}
      if (!lc) lc = String(h.company || dir || "");
      const box = st.companies.get(canon(lc))?.leads?.[0]?.box;
      // Also drop it when another hold card is the same company (a tracker row named "Spectra Systems" and the folder "spektra-ai-native-trainee").
      const sameJob = items.some((o) => o !== h && o.subkind === "hold" && canon(String(o.company || "")) === canon(lc));
      if (leadNames.has(lc.toLowerCase()) || ["x", "d"].includes(box) || sameJob) items.splice(n, 1);
    }
  }
  // A ready card (a finished email) and a lead card for the same company are the same job: keep the ready card.
  {
    const ready = new Set(items.filter((x) => x.subkind === "ready").map((x) => String(x.company || "").toLowerCase()));
    for (let n = items.length - 1; n >= 0; n--) if (items[n].kind === "lead" && ready.has(String(items[n].company || "").toLowerCase())) items.splice(n, 1);
  }
  for (const i of items) {
    // A finished draft is a draft whatever doubt is on it (the user, 2026-11-02): the doubt shows on the card as
    // "Check first", but the card lives in Drafts only, never also in Needs a check or New leads. A company
    // with a ready or hold card is drafted too, whatever its grade.
    const co = String(i.company || "").toLowerCase();
    if (i.kind === "lead" && (draftedCo.has(co) || drafted.has(co))) i.drafted = true;
  }

  // ---- Automatic reconciliation: nobody should have to hand-edit a card to keep it true -----------
  // 1. The grade on a lead card is whatever leads.md says. A card written at 'B' and a lead regraded 'D'
  //    used to disagree until someone noticed.
  // 2. A card for a lead that was decided ([x] or [d]) with no application behind it, or a "send it"
  //    card for a company the tracker already shows as sent, is stale: drop it.
  // 3. A deadline in the lead row ("closes 2026-10-21") becomes the card's deadline; one that has
  //    passed becomes a doubt, because the posting may be gone.
  // 4. `inbox/card-meta.json` is merged onto every card for that company.
  const meta = readCardMeta();
  for (let n = items.length - 1; n >= 0; n--) {
    const i = items[n];
    const key = canon(i.company || "");
    const c = st.companies.get(key);
    if (!c) continue;
    const best = (c.tracker || []).map((t) => t.status).sort((a, b) => (STATUSES_RANK[b] ?? -1) - (STATUSES_RANK[a] ?? -1))[0];
    const applied = best && APPLIED_STATUSES.includes(best);
    const ld = (c.leads || [])[0];
    if (i.kind === "lead" && ld && /^[A-F]$/i.test(ld.grade || "")) i.grade = ld.grade.toUpperCase();
    if (i.kind === "lead" && ld && ["x", "d"].includes(ld.box) && !done0.complete?.[i.id]) { items.splice(n, 1); continue; }
    if ((i.subkind === "ready" || i.subkind === "hold") && applied && !done0.complete?.[i.id]) { items.splice(n, 1); continue; }
    if (c.closes && !i.deadline) {
      i.deadline = `${c.closes}T23:59:00+09:00`;   // end of the closing day in the user's current zone (your current city until 25 Dec 2026)
      if (c.closes < TODAY() && !i.doubt) i.doubt = `The posting's closing date (${c.closes}) has passed, so it may be gone. Confirm it is still open before spending time.`;
    }
    // Standing rule (the user, 2026-10-14): any application email written to a folder's outreach.md shows
    // on its card as copy-ready fields AND as an "Open in Gmail" compose button, whichever store or
    // section the card came from. This runs for every card so a new card type cannot forget it.
    {
      const fSlug = canonSlug(i, c);
      const blocks = readOutreach(fSlug).filter((b) => i.subkind === "followup" || !/follow[- ]?up/i.test(b.title));
      if (blocks.length) {
        i.mail ||= { to: "", blocks };
        if (!i.mail.blocks?.length) i.mail.blocks = blocks;
        if (!i.mail.to) i.mail.to = outreachTo(fSlug);
        const hasCompose = (i.buttons || []).some((b) => String(b.target || "").startsWith(GMAIL_COMPOSE));
        if (i.mail.to && !hasCompose) i.buttons = [...(i.buttons || []), gmailButton(i.mail.to, i.mail.blocks[0])];
      }
    }
    // A lead card whose folder is finished is a draft waiting to be sent, so it gets the same
    // "review, then send" steps as a hold card, not just the single "Passing on this one" tick.
    // Passing stays available from the card's menu (passOnDone). the user, 2026-10-14.
    if (i.kind === "lead" && c.folder && folderComplete(c.folder) && !applied && !done0.complete?.[i.id]) {
      i.steps = ["Review what's in the folder", "Send / submit it"];
      i.onDone = { markProcessed: "done", slug: c.display, tracker: { company: c.display, status: "sent", followUp: "+7d" } };
      i.passOnDone = { markProcessed: "skip", slug: c.display };
      i.workable = true;
    }
    // The cold segment's creative piece (creative-brief.md): the card shows the format, package, script and
    // handwritten lines, and the steps become the real work (make it, paste the link, send). the user, 2026-10-21.
    if (i.kind !== "signal" && i.kind !== "network" && i.subkind !== "followup") {
      const cr = readCreative(canonSlug(i, c));
      if (cr) {
        i.creative = cr;
        i.tags = [...new Set([...(i.tags || []), "creative"])];
        if (!applied && !done0.complete?.[i.id]) {
          i.steps = [cr.hand && !cr.script.length ? "Write and photograph the note (lines above)" : "Record the video or draw the piece (script above)", "Paste the link into the wrapper messages", "Send it: LinkedIn first, email second"];
          i.onDone ||= { markProcessed: "done", slug: c.display, tracker: { company: c.display, status: "sent", followUp: "+7d" } };
          i.workable = true;
        }
        if (cr.pdf && !(i.buttons || []).some((b) => /one-pager/i.test(b.label))) i.buttons = [...(i.buttons || []), { label: "Open one-pager (PDF)", action: "open", target: `applications/${cr.slug}/${cr.pdf}` }];
      }
    }
    if (i.mail && !i.mail.to) i.mail.to = outreachTo(canonSlug(i, c));
    const m = meta.get(key);
    if (m) {
      if (m.doubt) i.doubt = m.doubt;
      if (m.deadline) i.deadline = m.deadline;
      if (m.sub) i.sub = m.sub;
      if (m.lane) i.laneOverride = m.lane;   // "direct": skip the referral lane for this job
      if (m.copyText) i.copyText = m.copyText;
      if (m.tags?.length) i.tags = [...new Set([...(i.tags || []), ...m.tags])];
      if (m.buttons?.length) i.buttons = [...(i.buttons || []), ...m.buttons.filter((b) => !(i.buttons || []).some((x) => x.target === b.target))];
      if (m.note) i.background = `${i.background || ""}${i.background ? "\n\n" : ""}${m.note}`;
    }
    if ((i.subkind === "ready" || i.subkind === "hold") && i.mail && !i.mail.to && !(i.tags || []).includes("no email")) i.tags = [...(i.tags || []), "no email"];
  }

  // Every card that shows an application email gets the Open in Gmail button, even when its company name did
  // not join to a folder above (a lead card named "CodeStep (SDE Intern)" against the folder codehurdle-sde-intern,
  // the user, 2026-11-02). Opens a prefilled compose window only; nothing is sent.
  const slugByLead = new Map();
  for (const slug of existsSync(join(ROOT, "applications")) ? readdirSync(join(ROOT, "applications")) : []) {
    try { const lc = JSON.parse(readFileSync(join(ROOT, "applications", slug, "pack.json"), "utf8")).lead_company; if (lc) slugByLead.set(String(lc).toLowerCase(), slug); } catch {}
  }
  for (const i of items) {
    if (!i.mail && i.kind === "lead" && i.drafted) {
      const slug = slugByLead.get(String(i.company || "").toLowerCase());
      const blocks = slug ? readOutreach(slug).filter((b) => !/follow[- ]?up/i.test(b.title)) : [];
      if (blocks.length) i.mail = { to: outreachTo(slug), blocks };
    }
    if (!i.mail?.to || !i.mail.blocks?.length) continue;
    if ((i.buttons || []).some((b) => String(b.target || "").startsWith(GMAIL_COMPOSE))) continue;
    i.buttons = [...(i.buttons || []), gmailButton(i.mail.to, i.mail.blocks[0])];
  }

  // First-seen stamping. "New" has to mean something checkable, so the board records the first
  // time it ever rendered a card and never rewrites it. Without this, freshness would be a guess
  // off actions.json's mtime, which changes every time any skill appends anything.
  const st8 = readJSON(STATE, {});
  const coldStart = !st8.firstSeen;
  st8.firstSeen ||= {};
  let stamped = false;
  const nowISO = new Date().toISOString();
  const longAgo = new Date(Date.now() - (FRESH_DAYS + 30) * 86400000).toISOString();

  // Cold start (this feature's first ever run) has no history to read, and stamping every card
  // "now" would announce thirty old cards as new — the exact noise the section exists to remove.
  // So on that one run, anything with evidence of prior interaction is backdated: a ticked step,
  // a completion, a hand-added tag, or a Work-it intent all prove the card is not new. Everything
  // else is stamped now and the signal becomes exact from the next scout run onward.
  const touched = new Set([
    ...Object.keys(st8.steps || {}),
    ...Object.keys(st8.complete || {}),
    ...Object.keys(st8.tags || {}),
    ...(readJSON(INTENTS, { intents: [] }).intents || []).map((x) => x.id),
  ]);

  for (const i of items) {
    if (!st8.firstSeen[i.id]) {
      st8.firstSeen[i.id] = coldStart && touched.has(i.id) ? longAgo : nowISO;
      stamped = true;
    }
    i.firstSeen = st8.firstSeen[i.id];
    i.ageDays = (Date.now() - new Date(i.firstSeen)) / 86400000;
  }
  if (stamped) { try { writeFileSync(STATE, JSON.stringify(st8, null, 2)); } catch {} }

  // Which section a card lands in. This is the re-cut: **leads lead.** The old board opened with
  // "Do now" (every overdue follow-up, drafted-and-waiting card and one-off action), which meant
  // a scout run could add four fresh leads and they would render below thirty pieces of
  // housekeeping. A lead decays — a posting fills, a founder stops reading — and a follow-up does
  // not decay nearly as fast, so the fresh ones go on top and the aged, still-undecided ones sink
  // to their own section at the bottom rather than diluting the new pile.
  for (const i of items) i.section = sectionOf(i);

  // A draft shows the people who could refer him for that job (the user, 2026-11-02), read from inbox/referrals.md
  // through lib/referrals.mjs. Matched on the first word of the person's company, so a slug-named folder card
  // ("binance-tech-seeds-applied-ai") and a lead card ("Bincoin (Accelerator ...)") both find the same rows.
  const refPeople = loadReferrals().filter((p) => (p.company || p.job) && p.group !== "closed");
  const word = (x) => canon(String(x || "").split(/[\s(,\-]+/).filter(Boolean)[0] || "");
  for (const i of items) {
    if (i.section !== "waiting" || /^referral-/.test(String(i.id || ""))) continue;
    const hay = canon(`${i.company || ""} ${i.id || ""}`);
    const fw = word(i.company);   // a 3-letter name (SAP) matches only as the card's own first word, so it cannot also match WisePriors
    const hits = refPeople.filter((p) => { const w = word(p.company || p.job); return (w.length >= 4 && hay.includes(w)) || (w.length >= 3 && fw === w); });
    if (hits.length) i.referrals = hits.map((p) => ({ name: p.name, role: p.role, company: p.company, degree: p.degree, state: p.state, date: p.date, url: p.url, why: p.why, drafts: p.drafts }));
  }

  // How long the posting has been live (the user, 2026-11-04): a day-one application has the fewest rivals, so a draft's
  // posting age is the first thing the Drafts tab shows and sorts on. It comes from the lead row's "posted YYYY-MM-DD";
  // a month-only date ("2026-10") is unknown and sorts last.
  const companies = [...st.companies.values()];
  const firstWord = (x) => canon(String(x || "").split(/[\s(,\-]+/).filter(Boolean)[0] || "");
  // The apply-by rule (the user, 2026-11-04): apply within 3 days of the posting or 2 days of us finding it. Read as the later of
  // the two dates, so a job found late still gets its 2 days and nothing is overdue the moment it is found. "Found" is the
  // earliest of the lead row's `found` date, the day the board first saw the lead card, and the day it first saw this card.
  const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  for (const i of items) {
    if (!["waiting", "fresh"].includes(i.section) || /^referral-/.test(String(i.id || ""))) continue;
    let c = companies.find((x) => x.display.toLowerCase() === String(i.company || "").toLowerCase());
    if (!c) { const w = firstWord(i.company); const hits = w.length >= 3 ? companies.filter((x) => firstWord(x.display) === w) : []; if (hits.length === 1) c = hits[0]; }
    if (!i.posted) {
      const posted = postedOf(c);
      if (posted) { i.posted = posted; i.postedDays = Math.max(0, daysBetween(posted, TODAY())); }
    }
    const foundDates = [...(c?.leads || []).map((l) => l.found), st8.firstSeen?.[`lead-${c?.key}`], i.firstSeen].filter(Boolean)
      .map((d) => (String(d).length > 10 ? localDate(new Date(d)) : String(d))).sort();
    i.found = foundDates[0] || null;
    const by = [i.posted && addDays(i.posted, 3), i.found && addDays(i.found, 2)].filter(Boolean).sort();
    if (by.length) { i.applyBy = by[by.length - 1]; i.applyLeft = daysBetween(TODAY(), i.applyBy); }
  }
  // The referral lane (the user, 2026-11-04): generally ask for a referral first; if there is no reply 24 hours after the
  // ask went out, apply directly. A posting that closes inside 24 hours, or a card-meta lane of "direct", skips it.
  for (const i of items) {
    if (i.section !== "waiting" || /^referral-/.test(String(i.id || ""))) continue;
    i.lane = laneOf(i);
  }

  items.sort((a, b) =>
    (SECTION_RANK[a.section] ?? 9) - (SECTION_RANK[b.section] ?? 9) ||
    (a.section === "waiting" && b.section === "waiting" ? (a.postedDays ?? 9999) - (b.postedDays ?? 9999) : 0) ||
    (a.section === "waiting" && b.section === "waiting" ? (b.waitDays ?? 0) - (a.waitDays ?? 0) : 0) ||
    (gradeRank[a.grade] ?? 5) - (gradeRank[b.grade] ?? 5) ||
    new Date(b.firstSeen) - new Date(a.firstSeen) ||
    String(a.company).localeCompare(String(b.company)));
  return items;
}

/** The newest full posting date on a company's lead rows. A month-only date ("2026-10") counts as unknown. */
function postedOf(c) {
  const ds = (c?.leads || []).map((l) => l.posted).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "")).sort();
  return ds.length ? ds[ds.length - 1] : null;
}

/**
 * Where a draft stands on the referral lane: send the ask first; the moment it is out, apply directly (the user, 2026-11-06).
 * Kinds: send (ask not sent yet), wait (no longer produced), due (ask sent or apply-by reached: apply now),
 * replied (a person answered: read it first), direct (no open route, a near deadline, or card-meta says so).
 */
function laneOf(i) {
  const refs = i.referrals || [];
  if (i.laneOverride === "direct") return { kind: "direct", text: "Apply directly: this one is set to skip the referral lane." };
  if (i.applyBy && TODAY() >= i.applyBy)
    return { kind: "due", text: `The apply-by date (${i.applyBy}) is reached, so apply directly now: the referral window does not extend it.` };
  if (i.deadline && !isNaN(new Date(i.deadline)) && new Date(i.deadline) - Date.now() < 24 * 3600 * 1000 && new Date(i.deadline) > Date.now())
    return { kind: "direct", text: "The posting closes within 24 hours, so apply directly now and do not wait for a referral." };
  if (!refs.length) return { kind: "direct", text: "No open referral route on file: apply directly." };
  const replied = refs.find((r) => r.state === "replied" || r.state === "accepted");
  if (replied) return { kind: "replied", text: `${replied.name} has answered or accepted. Read the thread and use what they said before you apply.` };
  const sent = refs.filter((r) => ["invite-sent", "ask-sent", "inmail-sent", "sent", "nudged"].includes(r.state));
  if (sent.length) {
    // the user, 2026-11-06: the moment an ask is out, the job moves to Work now. Do not wait 24 hours to apply.
    const first = sent.map((r) => r.date).filter(Boolean).sort()[0];
    return { kind: "due", text: `Referral ask sent${first ? ` ${first}` : ""}. Apply directly now; do not wait for a reply.` };
  }
  return { kind: "send", text: "Send the referral ask first. As soon as it is sent, apply directly." };
}

/**
 * A card's section. Kind alone was never enough: a lead found this morning and a lead that has
 * sat undecided for three weeks are the same `kind` and want opposite treatment.
 */
function sectionOf(i) {
  const kind = i.kind || "action";
  // A flagged doubt beats the grade, the kind and the drafted state: a card with something that does
  // not add up must not sit quietly in "C and below" or "Drafts" where it reads as settled.
  // Finished work is filed under Drafts even with a doubt on it (the user, 2026-11-02): one job, one tab. The
  // doubt still renders on the card as "Check first".
  if ((i.subkind === "hold" || i.subkind === "ready") && i.kind !== "lead") return "waiting";
  if (i.kind === "lead" && i.drafted) return "waiting";
  if (i.doubt) return "review";
  // A drafted referral ask or DM is finished work waiting on him, so it sits with the drafts and not
  // in Other (the user, 2026-10-12).
  if (/^referral-/.test(String(i.id || ""))) return "waiting";
  if (kind === "lead" && i.drafted) return "waiting";
  if (kind === "lead") {
    if (/^[CDF]/i.test(String(i.grade || ""))) return "lower";
    // There is no "Old leads" tab (the user removed it 2026-10-12): an undecided A or B lead stays in
    // "New leads" at any age, so nothing undecided can sink out of sight. Age still orders it.
    return "fresh";
  }
  if (kind === "signal") return "signal";
  if (kind === "network") return "network";
  // A referral ask is warm-channel work whatever `kind` the authoring skill happened to use, and
  // it converts better than anything in the cold pile. Route it by subkind so it never gets lost
  // among the follow-ups.
  if (i.subkind === "referral" || i.subkind === "network") return "network";
  // Finished-but-unsent work is a draft whichever skill authored the card; a touch owed on something
  // already sent is a follow-up. Everything left over is "Other".
  if (i.subkind === "hold" || i.subkind === "ready") return "waiting";
  if (i.subkind === "followup") return "followups";
  return "now";
}

// ---------------------------------------------------------------------------
// Write-back
// ---------------------------------------------------------------------------
/**
 * Every write the board makes goes through scripts/lib/transitions.mjs: exact identity, a transition
 * table, one lock, all-or-nothing file writes, a journal for undo. This only translates a card's
 * `onDone` into one move. Returns { ok, text, journalId }; a failed write is not a completion, so the
 * caller keeps the card open and says why.
 */
async function runOnDone(item) {
  const d = item.onDone || {};
  const company = d.slug || d.tracker?.company || item.company;
  const ts = d.tracker?.status;
  let move;
  if (d.markProcessed === "skip") move = { to: "passed" };
  else if (d.markProcessed === "signal-skip") move = { to: "passed", source: "signals" };
  else if (d.markProcessed === "signal-promote") move = { to: "promoted", source: "signals" };
  else if (d.markProcessed === "done") move = ts && ts !== "sent" ? { to: ts } : { to: "applied", scope: ts ? "both" : "lead" };
  else if (ts) move = { to: ts === "sent" ? "applied" : ts, scope: "tracker" };
  else return { ok: true, text: "done (no repo write configured for this card)" };

  const slug = ((item.buttons || []).find((b) => b.action === "reveal" && /^applications\//.test(b.target || "")) || {}).target?.replace(/^applications\//, "") || "";
  const gm = (item.buttons || []).map((b) => String(b.label || "").match(/Gmail \(to ([^)]+)\)/)).find(Boolean);
  const r = txMove({
    company, ...move, followUp: d.tracker?.followUp,
    info: { role: String(item.sub || item.title || "").split(/\. /)[0], grade: item.grade, slug, channel: gm ? `Email to ${gm[1]}` : "" },
  });
  if (!r.ok) {
    const cands = r.candidates?.length ? ` (${r.candidates.length} candidates: press Work it on the exact posting, or use the new board)` : "";
    return { ok: false, text: `NOT recorded: ${r.message}${cands}` };
  }
  return { ok: true, text: [r.summary, ...(r.warnings || [])].filter(Boolean).join(" · "), journalId: r.id || null };
}

/** Reverse exactly what `snapshotForUndo` captured. Best-effort on the GitHub side — the file
 *  restores are what actually matter, a stale-closed issue is a minor loose end, not data loss. */
async function undoOnDone(snap) {
  // A move made through the engine is undone from its journal entry, by matching text, and refuses on a conflict.
  if (snap?.journal) {
    const r = txUndo(snap.journal);
    return r.ok ? { ok: true, text: [r.summary, ...(r.warnings || [])].join(" · ") } : { ok: false, text: `NOT undone: ${r.message}` };
  }
  // Entries written before the engine existed carry a line snapshot; restore those the old way.
  const log = [];
  if (snap?.trackerCreatedFor) {
    const file = join(ROOT, "applications/tracker.md");
    const row = loadTracker().find((r) => r.company.toLowerCase() === String(snap.trackerCreatedFor).toLowerCase());
    if (row) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.splice(row.line, 1);
      writeFileSync(file, lines.join("\n"));
      log.push("tracker row removed");
    }
  }
  if (snap?.tracker) {
    const file = join(ROOT, "applications/tracker.md");
    const lines = readFileSync(file, "utf8").split("\n");
    lines[snap.tracker.index] = snap.tracker.text;
    writeFileSync(file, lines.join("\n"));
    log.push("tracker row restored");
  }
  if (snap?.markProcessed) {
    const { file, index, text, onSignals } = snap.markProcessed;
    const lines = readFileSync(file, "utf8").split("\n");
    lines[index] = text;
    writeFileSync(file, lines.join("\n"));
    log.push(`${onSignals ? "signals.md" : "leads.md"} line restored`);
    const issuedPath = join(ROOT, "inbox/.issued.json");
    const hnId = (text.match(/item\?id=(\d+)/) || [])[1];
    const urlMatch = text.match(/https?:\/\/\S+/);
    const issued = existsSync(issuedPath) ? JSON.parse(readFileSync(issuedPath, "utf8")) : {};
    const issueNo = hnId ? issued[hnId] : urlMatch ? issued[`sig:${urlMatch[0]}`] : undefined;
    if (issueNo) {
      try {
        const state = execSync(`gh issue view ${issueNo} --json state -q .state`, { cwd: ROOT, encoding: "utf8" }).trim();
        if (state === "CLOSED") {
          execSync(`gh issue reopen ${issueNo} --comment ${JSON.stringify("Reopened via JobOps board undo — the earlier close was a mis-click.")}`, { cwd: ROOT, stdio: "pipe" });
          log.push(`GitHub issue #${issueNo} reopened`);
        }
      } catch (e) {
        log.push(`WARNING: could not reopen issue #${issueNo} — check by hand (${(e.message || "").split("\n")[0]})`);
      }
    }
  }
  return { ok: true, text: log.join(" · ") || "nothing to restore — this card made no tracked repo write" };
}

/** `open` on a repo path or an http(s) URL. Anything else is refused. */
function openTarget(target, reveal) {
  if (/^https?:\/\//i.test(target)) { execSync(`open ${JSON.stringify(target)}`); return `opened ${new URL(target).host}`; }
  const p = resolve(ROOT, target);
  if (!p.startsWith(resolve(ROOT))) return "refused: path is outside the repo";
  if (!existsSync(p)) return `not found: ${target}`;
  execSync(`open ${reveal ? "-R " : ""}${JSON.stringify(p)}`);
  return `${reveal ? "revealed" : "opened"} ${target}`;
}

/**
 * Every job that has gone out, newest first, for the sidebar's "Applied" view. Derived from the
 * tracker on every call (same definition as `applicationCounts`: tracker rows only), so nothing
 * moves by hand: ticking the last step of a "send it" card makes `runOnDone` write the row, and the
 * next read of this list has it. Served at /api/applied and returned by /api/check and /api/undo.
 */
function appliedRows() {
  const out = [];
  for (const c of loadState().companies.values()) {
    const best = (c.tracker || []).slice().sort((a, b) => (STATUSES_RANK[b.status] ?? -1) - (STATUSES_RANK[a.status] ?? -1))[0];
    if (!best || !APPLIED_STATUSES.includes(best.status)) continue;
    out.push({
      id: c.key, company: c.display, role: best.role || c.role || "", grade: String(best.grade || "").replace(/\*/g, ""),
      status: best.status, date: best.date || "", followUp: best.followUp || best.followUpManual || "",
      channel: best.channel || "", folder: c.folder?.slug ? `applications/${c.folder.slug}/` : "",
    });
  }
  return out.sort((a, b) => (/^\d{4}/.test(b.date) ? b.date : "").localeCompare(/^\d{4}/.test(a.date) ? a.date : "") || a.company.localeCompare(b.company));
}

/**
 * Every lead the user passed on (`[x]` in leads.md, which the "Passing on this one" tick and
 * `mark-processed --skip` both write), newest first, for the sidebar's "Passed" view. A company
 * that also has an applied tracker row is left out: it went out, so it lives under Applied.
 */
function passedRows() {
  const applied = new Set(appliedRows().map((r) => r.id));
  const out = [];
  for (const l of loadLeads()) {
    if (l.box !== "x" || applied.has(l.key)) continue;
    out.push({ id: l.key, company: l.name, role: l.role, grade: l.grade === "?" ? "" : l.grade, date: l.skipped || "", status: "passed", followUp: "", folder: "" });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.company.localeCompare(b.company));
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------
// Each section is one TAB and only one renders at a time. The first four are "core": they always
// exist, so an empty one says so instead of vanishing. Order is how the user asked for them.
// [key, tab label, panel title, hint, empty-state message, core]
const SECTIONS = [
  ["waiting",   "Drafts",     "Drafted, waiting on you", "Finished work that has not gone out, freshest posting first (the chip shows how many days the posting has been live; a day-one application has the fewest rivals). Referral lane: ask for a referral first, and the moment the ask is sent, apply directly. A posting fills and a founder stops reading, and a draft has no follow-up clock, so nothing else will remind you. Nothing here is sent for you.", "Nothing is waiting. Every draft has gone out.", true],
  ["review",    "Needs a check", "Doubts and discrepancies", "Cards where something does not add up (a date that disagrees, a requirement above the level, a source that contradicts another). They sit here and not in their grade's tab until you decide. The card says what to check first.", "Nothing has a doubt flagged.", false],
  ["followups", "Follow-ups", "Follow-ups due",          "A touch you owe on something already sent. Two touches max, then move on.", "No follow-ups are due.", true],
  ["referrals", "Referrals",  "Referrals", "The people who could refer him and where each ask stands, from inbox/referrals.md. Warm first: a referred application is read by a person, not a filter. Every message is his to send.", "No referral rows yet. /jobsearch queues them.", true],
  ["fresh",     "New leads",  "New leads",            `Undecided A and B leads, A first, newest first inside a grade. These decay: a posting fills and a founder stops reading, so work one or pass on it.`, "No new leads. Run /jobsearch to look for some.", true],
  ["lower",     "C and below", "Lower grades",          "Graded C or below: quiet-week filler or a stretch. Scouts do not write cards for these, so the board builds them from leads.md. Pass on one with a tick, or say 'work X' to run the whole pipeline on it.", "No C or D leads left undecided.", true],
  ["now",       "Other",      "Other actions",           "Anything else with your name on it.", "Nothing else is waiting.", false],
  ["network",   "Network",    "Network",                 "Warm paths, referrals, alumni asks, the highest-converting channel in the system.", "No network actions.", false],
  ["signal",    "Signals",    "Signals",                 "Funding hits, no posting exists yet.", "No signals.", false],
];
/** The Referrals tab: persons, not cards. Parsed from inbox/referrals.md by lib/referrals.mjs, grouped by where the ask stands. */
function referralsPanel() {
  const people = loadReferrals();
  const find = (p) => p.url || "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(`${p.name} ${p.company}`.trim());
  const row = (p) => `<details class="refrow">
      <summary><span class="refname">${esc(p.name)}</span><span class="refwho">${esc(p.role)}${p.company ? " @ " + esc(p.company) : ""}</span>
        ${p.degree ? `<span class="refchip">${esc(p.degree)}°</span>` : ""}<span class="refchip st-${esc(p.state)}">${esc(p.state)}${p.nudgeDue ? " · nudge due" : ""}</span>
        <span class="refdate">${esc(p.date)}</span></summary>
      <div class="refbody">
        <p class="refjob">${esc(p.job)}${p.mutuals ? ` · ${esc(p.mutuals)} mutuals` : ""}</p>
        ${p.why ? `<p class="refwhy">${esc(p.why)}</p>` : ""}
        <div class="btns"><button class="act" data-action="open" data-target="${esc(find(p))}">${p.url ? "Open LinkedIn profile" : "Find on LinkedIn"}</button></div>
        ${p.drafts.map((d) => `<div class="copybox"><div class="copyhead"><span>${esc(d.label)}</span>${copyBtn(d.text, "Copy")}</div><pre class="copytext">${esc(d.text)}</pre></div>`).join("")}
      </div>
    </details>`;
  const c = referralCounts(people);
  const summary = `<p class="refsum">${people.length} people · ${c.todo} to send · ${c.waiting} waiting · ${c.replied} replied · ${c.closed} closed</p>`;
  const groups = REF_GROUPS.map(([k, label, hint]) => {
    const rows = people.filter((p) => p.group === k).sort((a, b) => (a.degree === "1st" ? 0 : 1) - (b.degree === "1st" ? 0 : 1) || String(b.date).localeCompare(String(a.date)));
    if (!rows.length) return "";
    return `<h3 class="refh">${esc(label)} <span class="count">${rows.length}</span></h3><p class="hint">${esc(hint)}</p>${rows.map(row).join("")}`;
  }).join("");
  return summary + (groups || "");
}
const REPORT_HINT = "One block per day JobOps ran, newest first: what the day found and what is still open, with the hosts, APIs and platforms it reached folded underneath.";
const REPORT_EMPTY = "No runs logged yet. The next scout run will appear here.";
const SECTION_RANK = Object.fromEntries(SECTIONS.map(([k], n) => [k, n]));

/**
 * The Work-it button has three honest states, because the button used to imply more than it
 * does. Pressing it writes to `inbox/intents.json` and nothing else happens: no Claude session
 * is listening, and nothing can be, since a node server has no channel into a running session.
 * The only thing that picks an intent up is the session-start routine. So the button says
 * "queued" until a session has actually handled it, and only then says it is done.
 */
const workBtn = (i, queued, handled, cmd) => {
  if (i.workable === false) return "";
  // Five honest states. The button has always been required to say exactly what it did, because
  // "queued for Claude" once implied work was starting when nothing at all was listening. With a
  // live session the press really does start work, so the label has to be able to say that too.
  let state = "", label = "Work it →";
  if (cmd?.status === "running") { state = "running"; label = "Claude is on it…"; }
  else if (cmd?.status === "done") { state = "claudedone"; label = "done by Claude ✓"; }
  else if (cmd?.status === "failed") { state = "claudedone"; label = "Claude hit a problem"; }
  else if (cmd?.status === "pending") { state = "dispatched"; label = "sent to Claude ✓"; }
  else if (handled.has(i.id)) { state = "claudedone"; label = "done by Claude ✓"; }
  else if (queued.has(i.id)) { state = "queued"; label = "queued for Claude ✓"; }
  return `<button class="act work ${state}" data-action="work" data-company="${esc(i.company || "")}" data-kind="${esc(i.kind || "action")}" title="Claude researches, tailors and drafts this. It never sends or submits anything for you.">${label}</button>`;
};

/** The receipt a finished command leaves on its card. A result line is the only proof the
 *  session actually did the thing, so it is rendered even when the command failed. */
const cmdLine = (cmd) => {
  if (!cmd || (cmd.status !== "done" && cmd.status !== "failed")) return "";
  const txt = cmd.result || (cmd.status === "failed" ? "failed, no reason given" : "done");
  return `<p class="cmdresult${cmd.status === "failed" ? " failed" : ""}">${esc(txt)}</p>`;
};

/**
 * Cards write reasoning in markdown-lite (**bold**, `code`, blank-line paragraphs) because it's
 * the natural way to draft prose. Rendering it as literal asterisks in a wall of text is what
 * made the board unreadable, so this renders the same light subset actual browsers understand.
 */
const md = (s) => esc(s ?? "")
  .split(/\n\s*\n/).map((para) => para
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/\n/g, "<br>"))
  .map((p) => `<p>${p}</p>`).join("");

const SUBKIND_LABEL = {
  followup: "follow-up", ready: "ready to send", hold: "drafted, waiting", other: "action",
};

// Common presets offered in the tag-add box. Free text is always allowed too — this is just
// what autocompletes, so repeat labels stay spelled the same way across cards.
const TAG_PRESETS = [
  "connection not accepted", "video required", "assignment required", "case study required",
  "waiting on reply", "recruiter unresponsive", "interview scheduled", "visa question open",
  "blocked on the user", "form gated", "needs manual review", "risky send",
];

/** Deadline badge: red if past, amber inside 48h, neutral otherwise. */
function deadlineBadge(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const ms = d - Date.now();
  const fmt = d.toLocaleString("en-US", { month: "short", day: "numeric",
    ...(iso.includes("T") ? { hour: "numeric", minute: "2-digit", hour12: true } : {}) });
  let cls = "normal", label = `Deadline ${fmt}`;
  if (ms < 0) { cls = "past"; label = `Deadline passed — was ${fmt}`; }
  else if (ms < 48 * 3600e3) { cls = "soon"; label = `Deadline ${fmt} (soon)`; }
  return `<p class="deadline ${cls}">${esc(label)}</p>`;
}

/**
 * One conversation per job. Every ask and Work-it press made from a card is a command with that
 * card's id, so the thread is simply those commands in order: what the user asked, and what the
 * session answered when it called `done --result` (or --result-file for a long answer).
 */
const threadsFor = () => {
  const out = {};
  for (const c of loadCQueue().commands) {
    if (!c.cardId || !["ask", "work"].includes(c.cmd)) continue;
    (out[c.cardId] ||= []).push({
      id: c.id, cmd: c.cmd, q: c.q || (c.cmd === "work" ? "Work it: start research, resume and outreach" : c.label || ""),
      status: c.status, result: c.result || "", queued: c.queued,
    });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => new Date(a.queued) - new Date(b.queued));
  return out;
};

/** Copy button: the text rides in data-copy, the shared copy handler does the rest. */
const copyBtn = (text, label) => `<button class="copybtn" data-copy="${esc(text)}">${esc(label)}</button>`;

/**
 * The messages from outreach.md as copy-ready fields. Each field has its own button so nothing has
 * to be selected by hand; the email button copies the body exactly as written in the file. Nothing
 * here sends anything: it is the same text, one click from the clipboard.
 */
const mailHtml = (m) => {
  if (!m?.blocks?.length) return "";
  return `<p class="lbl">Emails to send: copy each part</p>` + m.blocks.map((b, n) => `
    <div class="mail">
      <div class="mailtitle">${esc(b.title)}</div>
      ${n === 0 && m.to ? `<div class="mailrow"><span class="k">To</span><span class="v">${esc(m.to)}</span>${copyBtn(m.to, "Copy")}</div>` : ""}
      <div class="mailrow"><span class="k">Subject</span><span class="v">${esc(b.subject)}</span>${copyBtn(b.subject, "Copy")}</div>
      <div class="mailrow top"><span class="k">Email</span><pre class="v mailbody">${esc(b.body)}</pre>${copyBtn(b.body, "Copy email")}</div>
    </div>`).join("");
};


/**
 * The creative suggestion drawn from creative-brief.md: a format badge, why it fits, the package with what is
 * already built, a preview, the timed script as a table and the handwritten lines in a paper box. Short on
 * purpose: the full brief is one click away in the folder.
 */
const creativeHtml = (c) => {
  if (!c) return "";
  const pkg = c.pkg.map((p) => `<li class="${p.built ? "built" : "yours"}"><span class="st">${p.built ? "built" : "yours"}</span><span>${esc(p.text)}</span></li>`).join("");
  const script = c.script.length ? `<details class="cscript" open><summary>${esc(c.scriptTitle || "Script")}</summary>
      <table class="stbl"><thead><tr><th>Time</th><th>On screen</th><th>You say</th></tr></thead><tbody>${c.script.map((r) => `<tr><td class="t">${esc(r[0] || "")}</td><td>${esc(r[1] || "")}</td><td class="say">${esc(r[2] || "")}</td></tr>`).join("")}</tbody></table>
      ${c.recording ? `<p class="rec">${esc(c.recording)}</p>` : ""}</details>` : "";
  const hand = c.hand ? `<details class="cscript"><summary>Handwritten version</summary><div class="paper"><pre>${esc(c.hand)}</pre>${copyBtn(c.hand, "Copy lines")}</div></details>` : "";
  const prev = c.preview ? `<a class="cprev" href="/asset/${esc(c.slug)}/${esc(c.pdf || c.preview)}" target="_blank" rel="noopener" title="Open the one-pager"><img src="/asset/${esc(c.slug)}/${esc(c.preview)}" alt="Preview of the one-pager" loading="lazy"></a>` : "";
  const before = c.before.length ? `<ul class="cbefore">${c.before.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : "";
  return `<div class="creative">
    <div class="chead"><span class="clabel">Creative suggestion</span><span class="fmtbadge">${esc(c.format || "creative piece")}</span>${c.linkPending ? `<span class="pend" title="The wrapper messages still say [VIDEO LINK]">link not pasted yet</span>` : ""}</div>
    ${c.why ? `<p class="cwhy">${esc(c.why)}</p>` : ""}
    <div class="cgrid">${prev}<ul class="cpkg">${pkg}</ul></div>
    ${script}${hand}${before}
  </div>`;
};

/** "Cardco: Data Platform..." under a heading that already says Cardco: drop the repeat. */
const stripCo = (t, co) => {
  const p = `${co}: `;
  return co && String(t || "").startsWith(p) ? String(t).slice(p.length) : String(t || "");
};

const linkBtn = (b, short) => {
  const label = short ? b.label.replace(/\s*\(.*\)\s*$/, "") : b.label;
  return `<button class="act" data-action="${esc(b.action || "open")}" data-target="${esc(b.target || "")}" title="${esc(b.label)}">${esc(label)}</button>`;
};

/**
 * One card = one line you can scan (grade, company, what it is, one main button) and a body that
 * opens on click with everything else. Nothing was removed from the old card: the body holds the
 * same links, tags, talk box, steps, copy box and background, in the order you would use them, and
 * the three cryptic glyph buttons became a labelled "more" menu.
 */
const card = (i, done, queued, handled, cmds, live) => {
  // The most recent board-originated command for this card, if any. It is what turns the Work-it
  // button from a promise into a status.
  const cmd = cmds?.get(i.id);
  const checks = done.steps?.[i.id] || {};
  const steps = i.steps || [];
  const hit = steps.filter((_, n) => checks[n]).length;
  const complete = done.complete?.[i.id];
  const btns = [
    ...(i.buttons || []),
    ...(i.links || []).map((l) => ({ label: l.label, action: "open", target: l.url })),
  ];
  // fkind is the single filterable bucket: action cards split by subkind (followup/ready/
  // hold/other), everything else uses its top-level kind (lead/signal/network).
  const fkind = i.kind === "action" ? (i.subkind || "other") : i.kind;
  const gradeLetter = (i.grade || "").trim().charAt(0).toUpperCase();
  // Tags: once a card has been touched via the UI, done.tags[id] is the full authoritative
  // list (additions and removals both land there); untouched cards fall back to whatever the
  // skill authored in actions.json.
  const tags = done.tags?.[i.id] ?? i.tags ?? [];
  const seen = !!done.seen?.[i.id];
  const dismissed = !!done.dismissed?.[i.id];
  // Open by default only where something is waiting on the user's hands; everything else is a row he
  // can scan. His own choice always wins, and is remembered.
  const open = done.expanded?.[i.id] ? true : done.minimized?.[i.id] ? false : ["now", "waiting", "followups"].includes(i.section);
  const isHold = i.kind === "action" && i.subkind === "hold";
  const summary = isHold ? (i.sub || i.title) : stripCo(i.title, i.company);
  const gmail = btns.find((b) => /^Open in Gmail/.test(b.label));
  const links = btns.filter((b) => b !== gmail);
  const stepsLabel = i.onDone?.markProcessed === "skip"
    ? "Decision: tick to pass on this lead"
    : "Your steps: things only you can do";
  return `
<article class="card${open ? " open" : ""}${complete ? " done" : ""}${seen ? " seen" : ""}${dismissed ? " dismissed" : ""}" data-id="${esc(i.id)}" id="card-${esc(i.id)}"
  data-fkind="${esc(fkind)}" data-grade="${esc(gradeLetter)}" data-stuck="${i.stuck ? "1" : "0"}">
  <div class="row" role="button" tabindex="0" aria-expanded="${open}" title="Click to ${open ? "close" : "open"}">
    <span class="chev" aria-hidden="true"></span>
    ${i.grade ? `<span class="chip g${esc(gradeLetter)}" title="Grade ${esc(i.grade)}">${esc(i.grade)}</span>` : ""}
    <h3>${esc(i.company || i.title)}</h3>
    ${i.postedDays != null ? `<span class="chip live ${i.postedDays <= 1 ? "fresh" : i.postedDays <= 4 ? "mid" : "old"}" title="Posting dated ${esc(i.posted)}">${i.postedDays === 0 ? "live today" : `live ${i.postedDays}d`}</span>` : ""}
    ${i.applyBy ? `<span class="chip by ${i.applyLeft <= 0 ? "over" : i.applyLeft === 1 ? "soon" : ""}" title="Apply by ${esc(i.applyBy)}: the later of posting + 3 days and found + 2 days">${i.applyLeft < 0 ? `overdue ${-i.applyLeft}d` : i.applyLeft === 0 ? "apply today" : i.applyLeft === 1 ? "apply by tomorrow" : `apply by ${esc(i.applyBy.slice(5))}`}</span>` : ""}
    ${i.lane ? `<span class="chip lane ${esc(i.lane.kind)}" title="${esc(i.lane.text)}">${({ send: "referral first", wait: "waiting on referral", due: "apply now", replied: "referral replied", direct: "apply directly" })[i.lane.kind]}</span>` : ""}
    ${i.kind === "action" ? `<span class="chip sub">${esc(SUBKIND_LABEL[i.subkind] || "action")}</span>` : ""}
    ${i.subkind === "hold" && i.waitDays != null ? `<span class="chip age${i.waitDays >= 3 ? " old" : ""}" title="Drafted ${esc(i.since || "")}">${i.waitDays === 0 ? "drafted today" : `drafted ${i.waitDays}d ago`}</span>` : ""}
    <span class="summary">${esc(summary)}</span>
    <span class="prog" title="Steps you have ticked">${steps.length && (hit || ["now", "waiting", "followups"].includes(i.section)) ? `${hit}/${steps.length}` : ""}</span>
    <span class="rowact">${gmail ? linkBtn(gmail, true) : ""}${workBtn(i, queued, handled, cmd)}</span>
    <details class="menu"><summary title="More options" aria-label="More options">⋯</summary>
      <div class="menupop cardctl">
        ${i.passOnDone ? `<button class="ctlbtn ctlpass" data-action="pass">Pass on this lead</button>` : ""}
        <button class="ctlbtn ctlseen" data-action="seen">${seen ? "Mark as not seen" : "Mark as seen (fades it)"}</button>
        <button class="ctlbtn ctlclose" data-action="dismiss">Remove from the board</button>
      </div></details>
  </div>
  <div class="body">
    ${isHold ? `<p class="title">${esc(i.title)}</p>` : ""}
    ${i.sub ? `<p class="sub">${esc(i.sub)}</p>` : ""}
    ${deadlineBadge(i.deadline)}
    ${i.posted ? `<p class="liveline ${i.postedDays <= 1 ? "fresh" : i.postedDays <= 4 ? "mid" : "old"}"><b>Posting live ${i.postedDays === 0 ? "since today" : `${i.postedDays} day${i.postedDays === 1 ? "" : "s"}`}</b> (posted ${esc(i.posted)}). The fewer days, the fewer rivals.</p>` : ""}
    ${i.applyBy ? `<p class="byline ${i.applyLeft <= 0 ? "over" : i.applyLeft === 1 ? "soon" : ""}"><b>Apply by ${esc(i.applyBy)}</b> (the later of posted ${esc(i.posted || "unknown")} + 3 days and found ${esc(i.found || "unknown")} + 2 days).${i.applyLeft < 0 ? ` It is ${-i.applyLeft} day${i.applyLeft === -1 ? "" : "s"} past: apply today or pass on it.` : ""}</p>` : ""}
    ${i.lane ? `<p class="laneline ${esc(i.lane.kind)}"><b>Referral lane:</b> ${esc(i.lane.text)}</p>` : ""}
    ${i.doubt ? `<p class="doubtline"><b>Check first:</b> ${esc(i.doubt)}</p>` : ""}
    ${i.stuck ? `<p class="stuckline">Stuck: ${esc(i.stuck)}</p>` : ""}
    ${(i.referrals || []).length ? `<div class="refline"><p class="lbl">Referral route</p>${i.referrals.map((r) => `<details class="refrow"><summary><span class="refname">${esc(r.name)}</span><span class="refwho">${esc(r.role)}${r.company ? " @ " + esc(r.company) : ""}</span>${r.degree ? `<span class="refchip">${esc(r.degree)}°</span>` : ""}<span class="refchip st-${esc(r.state)}">${esc(r.state)}</span></summary><div class="refbody">${r.why ? `<p class="refwhy">${esc(r.why)}</p>` : ""}${r.url ? `<div class="btns"><button class="act" data-action="open" data-target="${esc(r.url)}">Open LinkedIn profile</button></div>` : ""}${r.drafts.map((d) => `<div class="copybox"><div class="copyhead"><span>${esc(d.label)}</span>${copyBtn(d.text, "Copy")}</div><pre class="copytext">${esc(d.text)}</pre></div>`).join("")}</div></details>`).join("")}</div>` : ""}
    <div class="btns">${links.map((b) => linkBtn(b)).join("")}</div>
    ${cmdLine(cmd)}
    ${creativeHtml(i.creative)}
    ${mailHtml(i.mail)}
    ${steps.length ? `<p class="lbl">${esc(stepsLabel)}</p><ul class="steps">${steps.map((s, n) => `
      <li><label><b class="stepn">${n + 1}</b><input type="checkbox" data-step="${n}"${checks[n] ? " checked" : ""}><span>${esc(s)}</span></label></li>`).join("")}</ul>` : ""}
    ${i.copyText ? `<div class="copybox">
      <div class="copyhead"><span>Message to send</span><button class="copybtn" data-copy="${esc(i.copyText)}">Copy</button></div>
      <pre class="copytext">${esc(i.copyText)}</pre>
    </div>` : ""}
    <div class="tags">${tags.map((t) => `<span class="tag">${esc(t)}<button class="tagx" data-tag="${esc(t)}" title="remove">×</button></span>`).join("")}
      <span class="tagadd"><input type="text" placeholder="+ add a label" list="tagpresets" maxlength="60"></span></div>
    <div class="chat">
      <button class="chatbtn" data-action="chat"${live ? "" : ` disabled title="Say go live in the Claude session to talk about this job"`}>Ask Claude about this job<span class="n"></span></button>
      <div class="chatpanel">
        <div class="thread"></div>
        <div class="quick">${[["What is the catch?", "What is the catch with this job? Anything that would rule it out for me?"], ["Draft the outreach", "Draft the outreach for this job."], ["Tailor my resume", "Tailor my resume for this job."], ["Should I pass?", "Should I pass on this one? Give me the honest call."]].map(([l, t]) => `<button type="button" data-text="${esc(t)}">${esc(l)}</button>`).join("")}</div>
        <div class="cardask"><input placeholder="Ask about ${esc(i.company || i.title)}…" maxlength="400"${live ? "" : " disabled"}><button class="act send" data-action="cardask"${live ? "" : " disabled"}>Send</button></div>
      </div>
    </div>
    ${i.background ? `<details class="why"><summary>Why this, and the background</summary><div class="bg">${md(i.background)}</div></details>` : ""}
  </div>
  <div class="cardfoot">
    <p class="fired">${complete ? esc(complete) : done.failed?.[i.id] ? `⚠ ${esc(done.failed[i.id])}` : ""}</p>
    ${complete ? `<button class="act undo" data-action="undo">Undo: this was a mistake</button>` : ""}
    ${dismissed ? `<button class="act restore" data-action="restore">Restore: bring this card back</button>` : ""}
  </div>
</article>`;
};

// --- Report tab: what each JobOps run touched, and how it went -----------------------------------
// Reads inbox/run-log.jsonl (lib/run-log.mjs). Before the first logged run it falls back to the
// latest-run-per-host ledger so the tab is never blank on day one.
const API_HOST = /(^api\.|^boards-api\.|algolia|\.wd\d+\.myworkdayjobs|raw\.githubusercontent|github\.io)/;
const hostType = (r) => r.kind === "browser" ? "platform (browser)" : r.kind === "source" ? "rows" : API_HOST.test(r.name) ? "API" : "website";
function reportRuns() {
  const logged = groupByRun(readRuns({ days: 30 }));
  if (logged.length) return { runs: logged, snapshot: false };
  const led = readJSON(join(ROOT, ".cache", "source-health.json"), { hosts: {} });
  const rows = Object.entries(led.hosts || {}).map(([name, v]) => ({
    kind: "http", name, status: v.lastOutcome, code: v.lastStatus, date: String(v.lastRunAt || "").slice(0, 10), at: v.lastRunAt,
  }));
  if (!rows.length) return { runs: [], snapshot: false };
  return { runs: [{ run: "snapshot", date: rows[0].date, at: rows[0].at, script: "latest known, before logging began", rows }], snapshot: true };
}
const isBad = (r) => !["ok", "partial-ok"].includes(r.status) && r.kind !== "source" || r.status === "degraded";
function reportBadCount() {
  const { runs } = reportRuns();
  return runs.length ? runs[0].rows.filter(isBad).length : 0;
}
// Day-wise view: one block per local day, newest first. A day holds the prose report the
// jobsearch run wrote (inbox/jobsearch-DATE.md) and, folded underneath, every host/API/platform
// that day's runs reached (inbox/run-log.jsonl). Either half can be missing for a day.
const PROMINENT = /^(open items|coverage|new a\/b leads|also graded|drafts written|cards added|problems)/i;
function reportMd(src, tables = false) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  // A bullet becomes [label, grade, rest]: "**Name**: B. text", "channel: text", or just text.
  const parse = (t) => {
    const m = t.match(/^\*\*(.+?)\*\*:?\s*(.*)$/) || t.match(/^([^:*`]{1,48}):\s+(.*)$/);
    if (!m) return [null, null, t];
    const g = m[2].match(/^([A-F])[.:]\s+(.*)$/);
    return g ? [m[1], g[1], g[2]] : [m[1], null, m[2]];
  };
  const emit = (items) => {
    if (!tables) return "<ul>" + items.map((t) => `<li>${inline(t)}</li>`).join("") + "</ul>";
    const rows = items.map(parse);
    const keyed = rows.filter((r) => r[0]).length * 2 >= rows.length;
    if (!keyed) return '<table class="rtab rsum"><tbody>' + items.map((t) => `<tr><td>${inline(t)}</td></tr>`).join("") + "</tbody></table>";
    const graded = rows.some((r) => r[1]);
    const head = `<thead><tr><th>Item</th>${graded ? "<th>Grade</th>" : ""}<th>Details</th></tr></thead>`;
    return `<table class="rtab rsum">${head}<tbody>` + rows.map(([k, g, v]) =>
      `<tr><td class="rk">${inline(k ?? "")}</td>${graded ? `<td>${g ? `<span class="rgrade rgrade${g}">${g}</span>` : ""}</td>` : ""}<td>${inline(v)}</td></tr>`).join("") + "</tbody></table>";
  };
  const out = []; let list = null, code = false;
  const closeList = () => { if (list) { out.push(emit(list)); list = null; } };
  for (const line of src.split("\n")) {
    if (line.startsWith("```")) { closeList(); out.push(code ? "</pre>" : '<pre class="rcode">'); code = !code; continue; }
    if (code) { out.push(esc(line) + "\n"); continue; }
    if (/^\s*- /.test(line)) { (list ||= []).push(line.replace(/^\s*- /, "")); continue; }
    closeList();
    const h = line.match(/^#{4,6} (.*)/);
    if (h) out.push(`<h5>${inline(h[1])}</h5>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  closeList(); if (code) out.push("</pre>");
  return out.join("");
}
function dayReports() {
  const dir = join(ROOT, "inbox"); const days = new Map();
  let names = []; try { names = readdirSync(dir); } catch { /* no inbox */ }
  for (const n of names) {
    const m = n.match(/^jobsearch-(\d{4}-\d{2}-\d{2})\.md$/); if (!m) continue;
    const text = readFileSync(join(dir, n), "utf8");
    const blocks = text.split(/^## /m).slice(1).map((b) => {
      const [title, ...rest] = b.split("\n");
      const secs = ("\n" + rest.join("\n")).split(/^### /m);
      const lead = secs.shift();
      return { title: title.trim(), lead, secs: secs.map((x) => { const [t, ...r] = x.split("\n"); return { title: t.trim(), body: r.join("\n") }; }) };
    });
    days.set(m[1], { date: m[1], blocks, runs: [] });
  }
  return days;
}
function renderReport(hint, emptyMsg) {
  const days = dayReports();
  const { runs, snapshot } = reportRuns();
  for (const g of runs) {
    if (!days.has(g.date)) days.set(g.date, { date: g.date, blocks: [], runs: [] });
    days.get(g.date).runs.push(g);
  }
  const ordered = [...days.values()].sort((a, b) => (b.date > a.date ? 1 : -1)).slice(0, 21);
  const hostTable = (g) => {
    const bad = g.rows.filter(isBad).length;
    const time = g.at && !snapshot ? new Date(g.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
    const trs = g.rows.map((r) => `<tr class="rrow${isBad(r) ? " bad" : ""}"><td>${esc(r.name)}</td><td>${esc(hostType(r))}</td><td><span class="rst rst-${esc(r.status)}">${esc(r.status)}</span></td><td class="mono">${esc(r.code ?? "")}</td><td class="mono">${r.rows != null ? esc(r.rows) : ""}</td><td>${esc(r.note || (r.stale ? "served stale copy" : ""))}</td></tr>`).join("");
    return `<h4>${time ? esc(time) + " · " : ""}${esc(g.script || "")} <span class="rsub">${g.rows.length} entries · ${bad ? bad + " with a problem" : "all ok"}</span></h4>
      <table class="rtab"><thead><tr><th>Platform / host</th><th>Type</th><th>Status</th><th>HTTP</th><th>Rows</th><th>Note</th></tr></thead><tbody>${trs}</tbody></table>`;
  };
  const groups = ordered.map((d, n) => {
    const bad = d.runs.reduce((a, g) => a + g.rows.filter(isBad).length, 0);
    const partial = d.blocks.some((b) => /PARTIAL RUN/.test(b.lead + b.secs.map((s) => s.body).join("")));
    const meta = [d.blocks.length ? `${d.blocks.length} report block${d.blocks.length > 1 ? "s" : ""}` : "no written report", d.runs.length ? `${d.runs.length} logged run${d.runs.length > 1 ? "s" : ""}` : "", bad ? `${bad} host problem${bad > 1 ? "s" : ""}` : d.runs.length ? "hosts ok" : ""].filter(Boolean).join(" · ");
    // Skim view first: counts, new leads, channel status, problems. Everything else is one fold.
    const bullets = (re) => d.blocks.flatMap((bl) => bl.secs.filter((x) => re.test(x.title)).flatMap((x) => x.body.split("\n").filter((l) => /^\s*- /.test(l)).map((l) => l.replace(/^\s*- /, "").replace(/\*\*/g, "").replace(/`/g, ""))));
    const short = (t, n) => { const first = t.split(/(?<=[.;])\s/)[0]; const r = first.length > n ? first.slice(0, n - 1) + "…" : first; return r; };
    const leads = bullets(/^new a\/b leads/i).map((t) => { const m = t.match(/^(.+?):\s*([A-F])[.:]\s*(.*)$/); return m ? { n: m[1], g: m[2], note: m[3] } : { n: short(t, 60), g: "", note: "" }; });
    const chans = bullets(/^coverage/i).map((t) => { const m = t.match(/^([^:]{1,40}):\s*(.*)$/); return m ? { n: m[1], t: m[2] } : { n: "", t: t }; });
    const probs = bullets(/^problems/i);
    const nDraft = bullets(/^drafts written/i).length;
    const chip = (n, label, warn) => `<span class="rchip${warn && n ? " warn" : ""}"><b>${n}</b> ${label}</span>`;
    const openItems = bullets(/^open items/i);
    const has = (re) => d.blocks.some((bl) => bl.secs.some((x) => re.test(x.title)));
    const chips = d.blocks.length ? `<div class="rchips">${has(/^new a\/b leads/i) ? chip(leads.length, "new A/B leads") : ""}${has(/^drafts written/i) ? chip(nDraft, "drafts written") : ""}${has(/^problems/i) ? chip(probs.length, "problems", true) : ""}${bad ? chip(bad, "host problems", true) : ""}</div>` : "";
    const leadHtml = leads.length ? `<table class="rtab rsum"><thead><tr><th>New lead</th><th>Grade</th><th>Why</th></tr></thead><tbody>${leads.map((l) => `<tr><td class="rk">${esc(l.n)}</td><td>${l.g ? `<span class="rgrade rgrade${l.g}">${l.g}</span>` : ""}</td><td>${esc(short(l.note, 90))}</td></tr>`).join("")}</tbody></table>` : "";
    const chanHtml = chans.length ? `<table class="rtab rsum"><thead><tr><th>Channel</th><th></th><th>Result</th></tr></thead><tbody>${chans.map((c) => { const ok = /not run|skipped|failed/i.test(c.t) ? "no" : /\bran\b|\bok\b/i.test(c.t) ? "yes" : ""; return `<tr><td class="rk">${esc(c.n)}</td><td>${ok === "yes" ? "✓" : ok === "no" ? "✗" : ""}</td><td>${esc(short(c.t, 110))}</td></tr>`; }).join("")}</tbody></table>` : "";
    const probHtml = probs.length ? `<ul class="rprob">${probs.map((t) => `<li>${esc(short(t, 150))}</li>`).join("")}</ul>` : "";
    const full = d.blocks.map((bl) => {
      const secs = bl.secs.map((x) => PROMINENT.test(x.title) ? `<div class="rsec"><h5>${esc(x.title)}</h5>${reportMd(x.body, true)}</div>` : `<details class="rfold"><summary>${esc(x.title)}</summary>${reportMd(x.body)}</details>`).join("");
      return `<div class="rblock"><h4>${esc(bl.title)}</h4>${reportMd(bl.lead)}${secs}</div>`;
    }).join("");
    const prose = d.blocks.length ? `${chips}${leadHtml ? `<h5>New leads</h5>${leadHtml}` : ""}${chanHtml ? `<h5>Channels</h5>${chanHtml}` : ""}${probHtml ? `<h5>Problems</h5>${probHtml}` : ""}${openItems.length ? `<h5>Still open</h5><ul class="rprob">${[...new Set(openItems)].map((t) => `<li>${esc(short(t, 120))}</li>`).join("")}</ul>` : ""}<details class="rfold"><summary>Full detail</summary>${full}</details>` : "";
    const hosts = d.runs.length ? `<details class="rfold"><summary>Hosts, APIs and platforms reached (${d.runs.reduce((a, g) => a + g.rows.length, 0)})</summary>${d.runs.map(hostTable).join("")}</details>` : "";
    return `<details class="dayrep rungrp"${n === 0 ? " open" : ""}><summary><span class="dayname">${esc(d.date)}</span>${partial ? ' <span class="rst rst-partial">partial</span>' : ""}<span class="rsub">${esc(meta)}</span></summary>${prose}${hosts}</details>`;
  }).join("");
  return `<div class="shead"><h2>Daily report</h2><label class="rfilter"><input type="checkbox" id="rbad"> problems only</label></div>
    <p class="hint">${esc(hint)}</p>
    ${groups || `<div class="emptystate" style="display:block"><p class="e1">${esc(emptyMsg)}</p></div>`}`;
}

function render() {
  const items = buildItems();
  const done = readJSON(STATE, { steps: {}, complete: {} });
  const intents = readJSON(INTENTS, { intents: [] }).intents || [];
  const pending = intents.filter((x) => !x.handled);
  const queued = new Set(pending.map((x) => x.id));
  const handled = new Set(intents.filter((x) => x.handled).map((x) => x.id));
  const open = items.filter((i) => !done.complete?.[i.id] && !done.dismissed?.[i.id]);
  const workNowN = buildWorkNow(open, loadReferrals(), TODAY()).counts.now;
  const finished = items.filter((i) => done.complete?.[i.id]).length;
  const apps = applicationCounts(loadState());
  const dismissedCount = items.filter((i) => done.dismissed?.[i.id] && !done.complete?.[i.id]).length;

  // The LIVE pill is not a claim, it is the age of a heartbeat written by a process the session
  // owns. That is the whole reason it can be trusted: nothing has to remember to switch it off.
  const sess = session();
  const livePill = sess.live
    ? `<span class="pill live" id="livepill" title="${esc(sess.note || "")}">● LIVE <b>listening</b></span>`
    : `<span class="pill dead" id="livepill" title="${esc(sess.reason || "")}">○ not live</span>`;

  // Free text straight into the session. Disabled, visibly and with the reason, when nothing is
  // listening — a box that swallows a question is worse than no box.
  const askBox = `<div class="askbar${sess.live ? "" : " off"}">
    <input id="askinput" placeholder="${sess.live
      ? "Ask anything, or type a slash command (e.g. /job-scout)"
      : "No session listening — say &quot;go live&quot; in a Claude session to enable this"}"
      ${sess.live ? "" : "disabled"}>
    <button id="asksend" class="act send" ${sess.live ? "" : "disabled"}>Send →</button>
  </div>`;

  // Board-originated commands, newest per card. Only presses that came from *this* board are
  // mapped back onto cards; a command typed into the ask bar has no card and is not shown here.
  const cmds = new Map();
  for (const c of loadCQueue().commands) {
    if (!c.cardId || c.cmd === "ask") continue;   // asks live in the thread, not on the Work-it button
    const prev = cmds.get(c.cardId);
    if (!prev || new Date(c.queued) >= new Date(prev.queued)) cmds.set(c.cardId, c);
  }

  // A deadline is the one thing on this board that's genuinely time-bound, so it gets its own
  // panel above everything else regardless of which section or filter the card lives under.
  const withDeadline = open.filter((i) => i.deadline && !isNaN(new Date(i.deadline)));
  withDeadline.sort((a, b) => new Date(a.deadline) - new Date(b.deadline));
  const deadlinePanel = withDeadline.length ? `<div class="deadlines">
    <h2>Deadlines</h2>
    ${withDeadline.map((i) => {
      const d = new Date(i.deadline);
      const past = d - Date.now() < 0;
      const fmt = d.toLocaleString("en-US", { month: "short", day: "numeric",
        ...(String(i.deadline).includes("T") ? { hour: "numeric", minute: "2-digit", hour12: true } : {}) });
      return `<a href="#card-${esc(i.id)}" class="dlrow ${past ? "past" : ""}">
        <span class="dlwhen">${esc(fmt)}</span><span class="dlwhat">${esc(i.company || i.title)}${past ? " — passed" : ""}</span></a>`;
    }).join("")}
  </div>` : "";

  // What is still open in a section (not ticked, not removed). Everything below counts from this.
  const openOf = (k) => items.filter((i) => i.section === k && !done.complete?.[i.id] && !done.dismissed?.[i.id]);
  // Sent rows whose clock runs out in the next 3 days. They have no card yet, so the Follow-ups tab
  // lists them read-only under "Coming up": a reminder before it is overdue, not after.
  const todayISO = TODAY();
  const soonISO = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  const comingUp = [...loadState().companies.values()]
    .filter((c) => (c.status === "sent" || c.status === "followed-up") && c.followUp && c.followUp > todayISO && c.followUp <= soonISO)
    .sort((x, y) => String(x.followUp).localeCompare(String(y.followUp)));
  const dayLabel = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const comingHtml = comingUp.length ? `<div class="coming"><h3>Coming up, next 3 days</h3>
      ${comingUp.map((c) => `<div class="comingrow"><span class="cwhen">${esc(dayLabel(c.followUp))}</span><span class="cwhat">${esc(c.display)}</span><span class="csub">${esc(c.status)} ${esc(c.since || "")}${c.role ? " · " + esc(c.role) : ""}</span></div>`).join("")}
    </div>` : "";

  // The Referrals tab counts people still in play (to send, waiting, replied), not cards.
  const refC = referralCounts();
  const countOf = (k) => (k === "referrals" ? refC.todo + refC.waiting + refC.replied : openOf(k).length);
  const presentTabs = SECTIONS.filter(([k, , , , , core]) => core || items.some((i) => i.section === k));
  const TAB_KEYS = presentTabs.map(([k]) => k);
  // Where to land: whatever needs you most. An overdue follow-up beats a stale draft beats a fresh lead.
  const defaultTab = ["followups", "waiting", "review", "fresh", "lower", "now", "network", "signal"].find((k) => TAB_KEYS.includes(k) && openOf(k).length) || TAB_KEYS[0];

  const body = presentTabs.map(([kind, , title, hint, emptyMsg]) => {
    const mine = items.filter((i) => i.section === kind);
    const left = countOf(kind);
    return `<section id="s-${kind}" class="tabpanel${left ? "" : " allclear filtered-empty"}" role="tabpanel" aria-labelledby="t-${kind}" data-tab="${kind}">
      <div class="shead"><h2>${esc(title)}</h2><span class="count">${left}</span></div>
      <p class="hint">${esc(hint)}</p>
      ${kind === "referrals" ? `<div class="refs">${referralsPanel()}</div>` : ""}
      <div class="cards">${mine.map((i) => card(i, done, queued, handled, cmds, sess.live)).join("")}</div>
      <div class="emptystate"><p class="e1">${esc(emptyMsg)}</p><p class="e2">No cards in this tab match the filters.</p></div>
      ${kind === "followups" ? comingHtml : ""}
    </section>`;
  }).join("");

  // The banner exists because "queued for Claude" was doing work the system does not do.
  // Nothing is listening to intents.json; the next session reads it. Say so, and say the words.
  // The banner has one job: say truthfully what will happen to the queued intents. That answer
  // changed the moment a session could be live, and a banner still saying "nothing is listening"
  // while the pill says LIVE is the same lie the Work-it button used to tell.
  const banner = pending.length ? `<div class="banner">
    <b>${pending.length} queued for Claude</b> — ${esc(pending.map((x) => x.company).join(", "))}.
    ${sess.live
      ? `A session <b>is</b> listening — say <code>run intents</code> to have it pick these up now.`
      : `Nothing is listening right now: open a Claude session and say <code>run intents</code> (or anything at all, it runs at session start).`}
  </div>` : "";

  const tabBar = presentTabs.map(([k, label], n) => {
    const count = countOf(k);
    const urgent = (k === "followups" && count > 0) || (k === "waiting" && openOf("waiting").some((i) => (i.waitDays ?? 0) >= 3));
    return `<button role="tab" id="t-${k}" class="tab${urgent ? " urgent" : ""}" data-tab="${k}" aria-controls="s-${k}" aria-selected="false" tabindex="-1" title="${esc(label)} (press ${n + 1})"><span class="tl">${esc(label)}</span><span class="tn">${count}</span></button>`;
  }).join("");
  // One rule per tab: only the panel that matches <html data-tab> is displayed. Pure CSS, so there is
  // no flash of every section before a script runs.
  const tabCss = TAB_KEYS.map((k) => ` html[data-tab="${k}"] #s-${k}{display:block}\n html[data-tab="${k}"] .tab[data-tab="${k}"]{color:var(--fg);border-bottom-color:var(--fg);font-weight:600}`).join("\n");

  const stuckCount = items.filter((i) => i.stuck && !done.complete?.[i.id]).length;
  const KIND_CHIPS = [
    ["", "All"], ["followup", "Follow-ups"], ["ready", "Ready to send"], ["hold", "Drafted, waiting"],
    ["lead", "Leads"], ["signal", "Signals"], ["network", "Network"],
  ];
  const GRADE_CHIPS = [["", "All"], ["A", "A"], ["B", "B"], ["C", "C"], ["D,F", "D/F"]];
  const filters = `<div class="filters">
    <div class="chipgroup" data-group="grade">
      <span class="lbl">Grade</span>
      ${GRADE_CHIPS.map(([v, l]) => `<button class="chip-btn${v === "" ? " active" : ""}" data-value="${esc(v)}">${esc(l)}</button>`).join("")}
    </div>
    <div class="chipgroup" data-group="stuck">
      <button class="chip-btn stuckbtn" data-value="1">Stuck only${stuckCount ? ` (${stuckCount})` : ""}</button>
    </div>
  </div>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>JobOps</title>
<meta name="color-scheme" content="dark light">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;600&display=swap">
<script>(function(){var t=null;try{t=localStorage.getItem("jobops-theme")}catch(e){}if(t!=="dark"&&t!=="light")t=(window.matchMedia&&matchMedia("(prefers-color-scheme: light)").matches)?"light":"dark";document.documentElement.dataset.theme=t})()</script>
<script>(function(){var K=${JSON.stringify(TAB_KEYS)},D=${JSON.stringify(defaultTab)},t=D;try{var h=location.hash.slice(1),s=JSON.parse(localStorage.getItem("jobops-tab")||"null");
if(K.indexOf(h)>-1)t=h;else if(s&&s.d===new Date().toDateString()&&K.indexOf(s.t)>-1)t=s.t;}catch(e){}document.documentElement.dataset.tab=t})()</script>
<style>
 :root{
   --bg:#fff; --fg:#0a0a0a; --mute:#6b6b6b; --faint:#9c9c9c;
   --line:#e8e8e8; --line2:#cfcfcf; --soft:#f6f6f6; --inv:#0a0a0a; --oninv:#fff;
 }
 html[data-theme="dark"]{
   --bg:#0a0a0a; --fg:#f4f4f4; --mute:#a3a3a3; --faint:#6b6b6b;
   --line:#242424; --line2:#3a3a3a; --soft:#141414; --inv:#f4f4f4; --oninv:#0a0a0a;
 }
 *{box-sizing:border-box;margin:0}
 html{scroll-behavior:smooth;background:var(--bg)}
 body{background:var(--bg);color:var(--fg);
   font:14px/1.6 -apple-system,BlinkMacSystemFont,"Inter","Helvetica Neue","Segoe UI",sans-serif;
   padding:0 24px 96px;max-width:1120px;margin:0 auto;-webkit-font-smoothing:antialiased}
 code,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
 button{font:inherit;color:inherit}
 ::selection{background:var(--inv);color:var(--oninv)}

 /* ---------- header ---------- */
 .top{padding:28px 0 4px}
 .titlerow{display:flex;align-items:center;gap:12px}
 h1{font-size:19px;letter-spacing:-.025em;font-weight:650}
 .titlerow .ctlbtn{margin-left:auto}
 .stamp{color:var(--mute);font-size:12.5px;margin-top:3px}
 .stamp b{color:var(--fg);font-weight:600}
 .linky{background:none;border:none;color:var(--mute);font-size:12.5px;cursor:pointer;
   padding:0;text-decoration:underline;text-underline-offset:3px}
 .linky:hover{color:var(--fg)}
 .tools{display:flex;gap:20px;margin-top:12px}
 .layout{display:grid;grid-template-columns:196px minmax(0,1fr);gap:44px;align-items:start;margin-top:8px}
 .main{min-width:0}
 .side{position:sticky;top:0;padding-top:16px;max-height:100vh;overflow-y:auto;scrollbar-width:thin;font-size:13px}
 .sbox{margin:0 0 24px}
 .sbox h4{font-size:11px;text-transform:uppercase;letter-spacing:.09em;color:var(--faint);font-weight:600;margin:0 0 9px;display:flex;gap:6px;align-items:baseline}
 .side .filters{flex-direction:column;align-items:stretch;gap:14px}
 .side .chipgroup{gap:4px;align-items:center}
 .side .chipgroup .lbl{width:100%;margin:0 0 2px}
 .side .chip-btn{border:1px solid var(--line);border-radius:6px;padding:2px 9px}
 .side .chip-btn.active{border-color:var(--fg)}
 .sw{display:flex;align-items:center;gap:9px;padding:5px 0;color:var(--mute);cursor:pointer}
 .sw input{accent-color:var(--fg);margin:0}
 .sw input:disabled{opacity:.4;cursor:default}
 .sw:has(input:disabled){opacity:.6;cursor:default}
 .sw .n{margin-left:auto;font-variant-numeric:tabular-nums;color:var(--faint)}
 #appliedpanel,#passedpanel,#reportpanel{display:none}
 body.show-applied #appliedpanel,body.show-passed #passedpanel,body.show-report #reportpanel{display:block}
 body.show-applied .tabs,body.show-applied .tabpanel,body.show-applied .allclear-msg,
 body.show-passed .tabs,body.show-passed .tabpanel,body.show-passed .allclear-msg,
 body.show-report .tabs,body.show-report .tabpanel,body.show-report .allclear-msg{display:none!important}
 .aprow{display:grid;grid-template-columns:92px minmax(0,1.3fr) minmax(0,1.6fr) auto auto;gap:12px;align-items:center;
   padding:9px 12px;border:1px solid var(--line);border-radius:10px;margin-top:8px;font-size:13.5px}
 .aprow.new{border-color:var(--fg)}
 .aprow .apd{color:var(--mute);font-variant-numeric:tabular-nums}
 .aprow .apc{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .aprow .apr{color:var(--mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .aprow .aps{font-size:11.5px;padding:1px 8px;border-radius:99px;background:var(--soft);color:var(--mute)}
 .aprow .apf{color:var(--faint);font-size:12px;font-variant-numeric:tabular-nums;min-width:70px;text-align:right}
 @media (max-width:880px){.aprow{grid-template-columns:1fr auto;} .aprow .apr,.aprow .apf{display:none}}
 .sidebtn{background:none;border:1px solid var(--line);border-radius:6px;padding:5px 11px;color:var(--mute);cursor:pointer;font-size:12.5px}
 .sidebtn:hover{color:var(--fg);border-color:var(--fg)}
 .help summary{cursor:pointer;color:var(--mute);font-size:13px;list-style:none}
 .help summary::before{content:"+";display:inline-block;width:12px;color:var(--faint)}
 .help[open] summary::before{content:"–"}
 .help summary:hover{color:var(--fg)}
 .help .helptext{margin-top:10px}
 @media (max-width:880px){
   .layout{grid-template-columns:1fr;gap:6px}
   .side{position:static;max-height:none;overflow:visible;display:flex;flex-wrap:wrap;gap:12px 28px;padding:14px 0 6px;border-bottom:1px solid var(--line)}
   .sbox{margin:0}
   .side .filters{flex-direction:row;flex-wrap:wrap}
   .side .chipgroup .lbl{width:auto;margin-right:6px}
   .help{flex-basis:100%}
 }
 #fcount{color:var(--fg);font-weight:600}
 .panel{margin-top:10px;padding:12px 14px;background:var(--soft);border-radius:8px}
 .panel[hidden]{display:none}
 .helptext p{font-size:13px;color:var(--mute);margin:0 0 7px;max-width:66ch}
 .helptext p:last-child{margin:0}
 .helptext b{color:var(--fg);font-weight:600}
 .tabs{position:sticky;top:0;z-index:20;background:var(--bg);display:flex;gap:2px;overflow-x:auto;scrollbar-width:none;
   margin-top:14px;border-bottom:1px solid var(--line)}
 .tabs::-webkit-scrollbar{display:none}
 .tab{flex:none;display:flex;align-items:center;gap:8px;background:none;border:none;border-bottom:2px solid transparent;
   margin-bottom:-1px;padding:11px 14px;color:var(--mute);font-size:13.5px;cursor:pointer;white-space:nowrap;
   transition:color .15s,border-color .15s}
 .tab:hover{color:var(--fg)}
 .tab:focus-visible{outline:2px solid var(--fg);outline-offset:-3px;border-radius:6px}
 .tab .tn{font-size:11.5px;min-width:20px;text-align:center;padding:0 6px;border-radius:99px;background:var(--soft);
   color:var(--mute);font-weight:600;line-height:1.6}
 .tab.urgent .tn{background:#b45309;color:#fff}
 .tabpanel{display:none}
${tabCss}
 .rungrp{margin-top:14px} .dayrep{border:1px solid var(--line);border-radius:8px;padding:10px 14px} .dayrep>summary{cursor:pointer;font-size:15px;font-weight:600} .dayname{margin-right:4px} .dayrep h4{font-size:13.5px;margin:14px 0 4px} .rsec h5,.dayrep h5{font-size:12.5px;text-transform:uppercase;letter-spacing:.04em;color:var(--mute);margin:10px 0 4px} .dayrep ul{margin:4px 0 4px 18px} .dayrep p,.dayrep li{font-size:13.5px;line-height:1.5} .rfold{margin-top:10px} .rfold>summary{cursor:pointer;color:var(--mute);font-size:13px} .rsum{margin:4px 0 8px} .rsum td{vertical-align:top;line-height:1.45} .rsum .rk{white-space:nowrap;font-weight:600;width:1%;padding-right:16px} .rgrade{display:inline-block;min-width:22px;text-align:center;border:1px solid var(--line);border-radius:4px;font-weight:600;font-size:12px} .rgradeA{border-color:var(--fg)} .rchips{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 4px} .rchip{border:1px solid var(--line);border-radius:999px;padding:3px 12px;font-size:13px;color:var(--mute)} .rchip b{color:var(--fg)} .rchip.warn{border-color:var(--fg)} .rprob{margin:4px 0 4px 18px} .rcode{font-size:12px;overflow:auto;max-height:260px;background:var(--line);padding:8px;border-radius:6px}
 .rsub{font-weight:400;color:var(--mute);font-size:12.5px;margin-left:6px}
 .refsum{color:var(--mute);font-size:13px;margin:4px 0 12px} .refh{font-size:14px;margin:18px 0 2px;display:flex;gap:8px;align-items:center}
 .refrow{border:1px solid var(--line);border-radius:10px;margin:6px 0;background:var(--soft)} .refrow>summary{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:9px 12px;cursor:pointer;list-style:none}
 .refrow>summary::-webkit-details-marker{display:none} .refname{font-weight:600} .refwho{color:var(--mute);font-size:13px;flex:1 1 220px}
 .refchip{font-size:11.5px;padding:1px 8px;border-radius:99px;border:1px solid var(--line);color:var(--mute)} .refchip.st-queued,.refchip.st-drafted,.refchip.st-accepted{color:var(--fg);border-color:var(--fg)}
 .refchip.st-replied{background:#15803d;color:#fff;border-color:#15803d} .refdate{color:var(--faint);font-size:12px;font-variant-numeric:tabular-nums}
 .refbody{padding:2px 12px 12px} .refjob{margin:2px 0;color:var(--mute);font-size:12.5px} .refwhy{margin:6px 0;font-size:13px}
 .rtab{width:100%;border-collapse:collapse;font-size:13px} .rtab th{text-align:left;color:var(--mute);font-weight:500;padding:4px 8px;border-bottom:1px solid var(--line)}
 .rtab td{padding:5px 8px;border-bottom:1px solid var(--line)}
 .rst{display:inline-block;padding:0 8px;border-radius:99px;border:1px solid var(--line2);font-size:11.5px;font-weight:600}
 .rst-blocked,.rst-error,.rst-http,.rst-failed,.rst-degraded{background:var(--inv);color:var(--oninv);border-color:var(--inv)}
 .rst-stale,.rst-empty,.rst-partial{border-style:dashed}
 .rfilter{margin-left:auto;font-size:12.5px;color:var(--mute)}
 #reportpanel.onlybad .rrow:not(.bad){display:none} #reportpanel.onlybad .dayrep:not(:has(.rrow.bad)){display:none}
 .emptystate{display:none;padding:44px 0 28px;text-align:center;color:var(--mute)}
 .emptystate .e2{display:none}
 section.filtered-empty .emptystate{display:block}
 section.filtered-empty:not(.allclear) .e1{display:none}
 section.filtered-empty:not(.allclear) .e2{display:block}
 .coming{margin-top:26px;border-top:1px solid var(--line);padding-top:14px}
 .coming h3{font-size:11px;text-transform:uppercase;letter-spacing:.09em;color:var(--faint);font-weight:600;margin:0 0 6px}
 .comingrow{display:flex;gap:14px;align-items:baseline;padding:6px 0;font-size:13.5px;border-bottom:1px solid var(--line)}
 .cwhen{flex:none;width:92px;color:var(--mute);font-variant-numeric:tabular-nums}
 .cwhat{flex:none;font-weight:600}
 .csub{color:var(--faint);font-size:12.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .filters{display:flex;flex-wrap:wrap;gap:8px 22px;align-items:center}
 .chipgroup{display:flex;gap:2px;flex-wrap:wrap;align-items:center}
 .chipgroup .lbl{color:var(--faint);font-size:11px;text-transform:uppercase;letter-spacing:.09em;margin-right:6px}
 .chip-btn{background:none;border:none;border-bottom:1px solid transparent;padding:2px 8px;
   color:var(--mute);font-size:12.5px;cursor:pointer;transition:color .15s}
 .chip-btn:hover{color:var(--fg)}
 .chip-btn.active{color:var(--fg);border-bottom-color:var(--fg);font-weight:600}
 .card.filtered-out{display:none}

 .pill{font-size:11.5px;font-weight:600;white-space:nowrap;cursor:default;display:inline-flex;
   align-items:center;gap:6px;border:1px solid var(--line2);border-radius:99px;padding:2px 10px;color:var(--mute)}
 .pill.live{border-color:var(--fg);color:var(--fg)}
 .pill.live b{font-weight:600}
 .askbar{display:flex;gap:10px;margin-top:14px;align-items:center}
 .askbar input{flex:1;background:none;border:none;border-bottom:1px solid var(--line2);
   padding:7px 0;color:var(--fg);font:inherit;font-size:14px;border-radius:0}
 .askbar input::placeholder{color:var(--faint)}
 .askbar input:focus{outline:none;border-bottom-color:var(--fg)}
 .askbar.off input{cursor:not-allowed}

 /* ---------- sections and cards ---------- */
 section{margin:30px 0 0;scroll-margin-top:60px}
 .shead{display:flex;align-items:baseline;gap:10px}
 h2{font-size:12px;text-transform:uppercase;letter-spacing:.12em;color:var(--fg);font-weight:650}
 .count{color:var(--mute);font-size:12px;font-variant-numeric:tabular-nums}
 .hint{color:var(--faint);font-size:12.5px;margin:3px 0 0;max-width:62ch}
 .cards{display:flex;flex-direction:column;gap:8px;margin-top:12px}

 .card{border:1px solid var(--line);border-radius:10px;position:relative;transition:opacity .2s,border-color .15s}
 .card:hover,.card.open{border-color:var(--line2)}
 .card.done{display:none}
 body.show-done .card.done{display:block;opacity:.4}
 .card.leaving{opacity:0;transform:translateX(10px);transition:.3s}
 section.allclear .cards{display:none} body.show-done section.allclear .cards{display:block}
 .card.seen{opacity:.5}
 .card.seen:hover{opacity:1}
 .card.dismissed{display:none}
 body.show-dismissed .card.dismissed{display:block;opacity:.35}

 .row{display:flex;align-items:center;gap:9px;padding:9px 12px;min-height:48px;cursor:pointer;border-radius:10px}
 .row:hover{background:var(--soft)}
 .row:focus-visible{outline:2px solid var(--fg);outline-offset:-2px}
 .chev{flex:none;width:7px;height:7px;margin:0 5px 0 2px;border-right:1.6px solid var(--mute);
   border-bottom:1.6px solid var(--mute);transform:rotate(-45deg);transition:transform .15s}
 .card.open .chev{transform:rotate(45deg)}
 .row:hover .chev{border-color:var(--fg)}
 .card h3{font-size:15px;font-weight:650;letter-spacing:-.015em;white-space:nowrap}
 .summary{flex:1;min-width:0;color:var(--mute);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .prog{flex:none;color:var(--faint);font-size:12px;font-variant-numeric:tabular-nums}
 .prog:empty{display:none}
 .rowact{display:flex;gap:6px;flex:none}
 .rowact .act{padding:3px 11px;white-space:nowrap}
 .menu{position:relative;margin:0;flex:none}
 .menu summary{padding:0 8px;border-radius:5px;font-size:17px;line-height:1.3;color:var(--faint)}
 .menu summary::before,.menu[open] summary::before{content:none}
 .menu summary:hover,.menu[open] summary{background:var(--soft);color:var(--fg)}
 .menupop{position:absolute;right:0;top:calc(100% + 4px);z-index:30;min-width:210px;background:var(--bg);
   border:1px solid var(--line2);border-radius:8px;padding:4px;display:flex;flex-direction:column;
   box-shadow:0 8px 24px rgba(0,0,0,.1)}
 .menupop .ctlbtn{text-align:left;padding:7px 10px;font-size:13px;color:var(--fg);border-radius:5px}
 .card.done .menu{display:none}

 .body{display:none;padding:2px 18px 14px 36px}
 .card.open .body{display:block}
 .cardfoot .fired,.cardfoot .act{margin:0 18px 12px 36px}
 .cardfoot .act{display:block}
 .ctlbtn{background:none;border:none;color:var(--faint);font-size:13px;cursor:pointer;
   padding:2px 7px;border-radius:5px;line-height:1.3;transition:.15s}
 .ctlbtn:hover{color:var(--fg);background:var(--soft)}
 .title{font-size:14.5px;color:var(--fg)}
 .sub{color:var(--mute);font-size:13.5px;margin-top:2px;max-width:66ch}
 .lbl{font-size:11px;text-transform:uppercase;letter-spacing:.09em;color:var(--faint);margin:18px 0 2px}

 /* grades read by shape, not colour: solid, outline, dashed, plain */
 .chip{font-size:10.5px;border-radius:4px;padding:1px 7px;font-weight:700;letter-spacing:.04em;line-height:1.5}
 .gA{background:var(--inv);color:var(--oninv);border:1px solid var(--inv)}
 .gB{background:none;color:var(--fg);border:1px solid var(--fg)}
 .gC{background:none;color:var(--mute);border:1px dashed var(--line2)}
 .gD,.gF{background:none;color:var(--faint);border:1px solid transparent}
 .chip.sub{background:none;color:var(--mute);border:1px solid var(--line);font-weight:600}
 .chip.age{background:none;color:var(--mute);border:1px solid var(--line);font-weight:600}
 .chip.age.old{color:#b45309;border-color:#b45309}

 .stuckline{margin-top:9px;border-left:2px solid var(--fg);color:var(--fg);font-size:13px;padding:2px 0 2px 11px}
 .deadline{margin-top:8px;font-size:12.5px;color:var(--mute);display:block}
 .deadline.soon,.deadline.past{color:var(--fg);font-weight:600}
 .deadlines{margin-top:14px;padding:10px 0 2px}
 .deadlines h2{margin-bottom:6px}
 .dlrow{display:flex;gap:14px;align-items:baseline;padding:3px 0;text-decoration:none;color:var(--fg);font-size:13px}
 .dlrow:hover .dlwhat{text-decoration:underline}
 .dlrow .dlwhen{color:var(--fg);font-weight:600;font-variant-numeric:tabular-nums;flex:none;min-width:110px}
 .dlrow.past .dlwhen,.dlrow.past .dlwhat{color:var(--faint)}

 .tags{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:16px}
 .tags:empty{display:none}
 .tag{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line2);color:var(--mute);
   border-radius:99px;padding:1px 4px 1px 10px;font-size:11.5px}
 .tagx{background:none;border:none;color:var(--faint);cursor:pointer;font-size:13px;line-height:1;padding:2px 6px;border-radius:99px}
 .tagx:hover{color:var(--fg)}
 .tagadd{opacity:.55;transition:opacity .15s}
 .card:hover .tagadd,.tagadd:focus-within{opacity:1}
 .tagadd input{background:transparent;border:1px dashed var(--line2);border-radius:99px;
   padding:1px 10px;color:var(--mute);font:inherit;font-size:11.5px;width:128px;transition:.15s}
 .tagadd input:focus{outline:none;border-style:solid;border-color:var(--fg);color:var(--fg);width:180px}
 .tagadd input::placeholder{color:var(--faint)}

 /* ---------- buttons ---------- */
 .btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
 .btns:empty{display:none}
 .act{background:none;border:1px solid var(--line2);border-radius:6px;padding:5px 13px;
   color:var(--fg);font-size:12.5px;cursor:pointer;transition:.15s}
 .act:hover{border-color:var(--fg)}
 .act:active{transform:translateY(1px)}
 .act:disabled{opacity:.35;cursor:not-allowed}
 .act.work{background:var(--inv);border-color:var(--inv);color:var(--oninv);font-weight:600}
 .act.work:hover{opacity:.85}
 .act.work.queued,.act.work.dispatched,.act.work.running,.act.work.claudedone{
   background:none;color:var(--fg);border-color:var(--fg);cursor:default;font-weight:500}
 .act.work.running{border-style:dashed}
 .act.send{background:var(--inv);border-color:var(--inv);color:var(--oninv);font-weight:600}
 .act.send:hover{opacity:.85}
 .act.undo,.act.restore{margin-top:2px}
 .cmdresult{margin-top:10px;border-left:2px solid var(--fg);font-size:13px;padding:2px 0 2px 11px;white-space:pre-wrap}
 .cmdresult.failed{border-left-style:dashed;color:var(--mute)}

 /* ---------- talk about this job ---------- */
 .chat{margin-top:16px}
 .chatbtn{background:none;border:1px solid var(--line2);border-radius:6px;padding:5px 13px;
   font-size:12.5px;color:var(--fg);cursor:pointer;transition:.15s;display:inline-flex;gap:8px;align-items:center}
 .chatbtn:hover{border-color:var(--fg)}
 .chatbtn:disabled{opacity:.4;cursor:not-allowed;border-style:dashed}
 .chatbtn .n{color:var(--fg);font-weight:650;font-variant-numeric:tabular-nums}
 .chatbtn .n:empty{display:none}
 .chat.open .chatbtn{border-color:var(--fg);font-weight:600}
 .chatpanel{display:none;margin-top:14px;padding:16px 18px;background:var(--soft);border-radius:8px}
 .chat.open .chatpanel{display:block}
 .thread{display:flex;flex-direction:column;gap:14px}
 .thread:empty{display:none}
 .msg .who{font-size:10.5px;text-transform:uppercase;letter-spacing:.1em;color:var(--faint);margin-bottom:2px}
 .msg .txt{font-size:14px;line-height:1.6;white-space:normal;word-wrap:break-word}
 .msg.you .txt{color:var(--mute)}
 .msg.claude .txt{color:var(--fg);border-left:2px solid var(--fg);padding-left:12px}
 .msg.wait .txt{color:var(--faint);border-left:2px dashed var(--line2);padding-left:12px}
 .msg.fail .txt{color:var(--mute);border-left:2px dashed var(--fg);padding-left:12px}
 .msg .txt code{background:var(--bg);padding:1px 5px;border-radius:4px;font-size:12.5px}
 .quick{display:flex;flex-wrap:wrap;gap:6px;margin-top:14px}
 .thread:empty + .quick{margin-top:0}
 .quick button{background:var(--bg);border:1px solid var(--line);border-radius:99px;padding:3px 12px;
   font-size:12px;color:var(--mute);cursor:pointer;transition:.15s}
 .quick button:hover{border-color:var(--fg);color:var(--fg)}
 .cardask{display:flex;gap:10px;margin-top:12px;align-items:center}
 .cardask input{flex:1;background:var(--bg);border:1px solid var(--line2);border-radius:6px;
   padding:7px 11px;color:var(--fg);font:inherit;font-size:13.5px}
 .cardask input:focus{outline:none;border-color:var(--fg)}
 .cardask input::placeholder{color:var(--faint)}

 /* ---------- emails from outreach.md ---------- */
 .mail{margin-top:10px;border:1px solid var(--line);border-radius:8px;padding:10px 12px}
 .mailtitle{font-size:12px;color:var(--mute);margin-bottom:6px}
 .mailrow{display:flex;gap:12px;align-items:center;padding:5px 0}
 .mailrow.top{align-items:flex-start}
 .mailrow + .mailrow{border-top:1px solid var(--line)}
 .mailrow .k{flex:none;width:56px;font-size:11px;text-transform:uppercase;letter-spacing:.09em;color:var(--faint)}
 .mailrow .v{flex:1;min-width:0;font-size:13.5px;word-break:break-word}
 .mailbody{margin:0;font:inherit;font-size:13.5px;line-height:1.6;white-space:pre-wrap;color:var(--fg)}
 .mailrow .copybtn{flex:none}

 /* ---------- steps, details, copy box ---------- */
 .steps{list-style:none;padding:0;margin:16px 0 0}
 .steps li+li{margin-top:1px}
 .steps label{display:flex;gap:11px;align-items:flex-start;cursor:pointer;font-size:14px;
   padding:5px 0;transition:opacity .15s}
 .doubtline{margin:10px 0 0;padding:8px 12px;border:1px solid var(--line2);border-left:3px solid var(--fg);border-radius:6px;font-size:13.5px;line-height:1.45}
 .steps .stepn{flex:none;min-width:1.2em;margin-top:1px;font-size:14px;font-weight:700;color:var(--faint);font-variant-numeric:tabular-nums}
 .steps .stepn::after{content:"."}
 .steps input{appearance:none;width:16px;height:16px;flex:none;margin-top:3px;border-radius:4px;
   border:1.5px solid var(--fg);background:transparent;cursor:pointer;position:relative;transition:.12s}
 .steps input:checked{background:var(--inv)}
 .steps input:checked::after{content:"";position:absolute;left:4.5px;top:1px;width:4px;height:8px;
   border:solid var(--oninv);border-width:0 2px 2px 0;transform:rotate(42deg)}
 .steps input:checked + span{color:var(--faint);text-decoration:line-through}

 details{margin-top:14px}
 summary{color:var(--mute);font-size:12.5px;cursor:pointer;list-style:none;
   display:inline-flex;align-items:center;gap:6px;user-select:none}
 summary::-webkit-details-marker{display:none}
 summary::before{content:"+";color:var(--faint);width:10px;transition:.15s}
 details[open] summary::before{content:"–"}
 summary:hover{color:var(--fg)}
 .bg{color:var(--mute);font-size:13.5px;margin-top:10px;line-height:1.65;max-width:68ch}
 .bg p{margin:0 0 10px} .bg p:last-child{margin-bottom:0}
 .bg strong{color:var(--fg);font-weight:600}
 .bg code{background:var(--soft);padding:1px 5px;border-radius:4px;font-size:12px}

 .copybox{margin-top:14px;border:1px solid var(--line);border-radius:8px;overflow:hidden}
 .copyhead{display:flex;align-items:center;justify-content:space-between;padding:7px 12px;
   font-size:11px;color:var(--mute);text-transform:uppercase;letter-spacing:.09em;border-bottom:1px solid var(--line)}
 .copybtn{background:var(--inv);border:none;border-radius:5px;padding:2px 11px;color:var(--oninv);
   font-size:12px;font-weight:600;cursor:pointer;text-transform:none;letter-spacing:0}
 .copybtn:hover{opacity:.85} .copybtn.copied{opacity:.6}
 .copytext{margin:0;padding:12px;font-size:13.5px;line-height:1.6;white-space:pre-wrap;font-family:inherit;max-height:280px;overflow-y:auto}

 .fired{color:var(--mute);font-size:12px;margin-top:10px}
 .fired:empty{display:none}
 .none{color:var(--mute);padding:56px 0;text-align:center}
 .allclear-msg{display:none}
 body.empty .allclear-msg{display:block}
 body.empty.show-done .allclear-msg{display:none}
 .banner{margin-top:14px;border:1px solid var(--line2);border-radius:6px;padding:9px 13px;font-size:13px;color:var(--mute)}
 .banner b{color:var(--fg)} .banner code{background:var(--soft);padding:1px 6px;border-radius:4px;font-size:12px}
 .toast{position:fixed;bottom:24px;left:50%;transform:translateX(-50%) translateY(80px);
   background:var(--inv);color:var(--oninv);border-radius:7px;padding:9px 18px;
   font-size:13px;transition:transform .22s;z-index:60}
 .toast.show{transform:translateX(-50%) translateY(0)}
 @media (max-width:640px){ body{padding:0 16px 80px} .top{padding-top:20px}
 .row{flex-wrap:wrap} .summary{order:5;flex-basis:100%;white-space:normal;padding-left:21px} }

 /* =====================================================================================
    MODERN SKIN (the user, 2026-10-21): same design language as /analytics. Overrides only; no
    selector above was renamed, so every script hook keeps working.
    ===================================================================================== */
 html[data-theme="dark"]{--bg:#05060b;--fg:#f4f5fb;--mute:#9aa1b9;--faint:#5b6280;--line:rgba(255,255,255,.07);--line2:rgba(255,255,255,.13);
   --soft:rgba(255,255,255,.05);--inv:#f4f5fb;--oninv:#06101a;--surf:rgba(17,20,32,.66);--surf2:rgba(28,32,50,.88);
   --a:#a78bfa;--b:#2dd4bf;--c:#fbbf24;--d:#fb7185;--ok:#34d399;--grad:linear-gradient(100deg,#a78bfa,#60a5fa 50%,#2dd4bf);--shadow:0 24px 60px -30px rgba(0,0,0,.75)}
 html[data-theme="light"]{--bg:#f5f6fb;--fg:#0d1130;--mute:#586084;--faint:#97a0c3;--line:rgba(15,20,70,.08);--line2:rgba(15,20,70,.15);
   --soft:rgba(15,20,70,.05);--inv:#0d1130;--oninv:#fff;--surf:rgba(255,255,255,.8);--surf2:rgba(255,255,255,.96);
   --a:#7c5cf0;--b:#0fb5a0;--c:#e89b0c;--d:#ec4d6e;--ok:#0fa56f;--grad:linear-gradient(100deg,#7c5cf0,#3b82f6 50%,#0fb5a0);--shadow:0 22px 50px -30px rgba(40,50,140,.35)}
 body{font:400 14.5px/1.55 "Inter",ui-sans-serif,-apple-system,"SF Pro Display","Segoe UI",system-ui,sans-serif;font-feature-settings:"cv11","ss01";max-width:1280px;position:relative;z-index:2;text-rendering:optimizeLegibility}
 code,.mono{font-family:"JetBrains Mono",ui-monospace,"SF Mono",Menlo,monospace}
 ::selection{background:var(--a);color:#06101a}
 .bgfx{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden}
 .bgfx:before{content:"";position:absolute;inset:-20%;background:radial-gradient(40% 36% at 10% 4%,rgba(124,92,240,.28),transparent 70%),radial-gradient(34% 32% at 94% 12%,rgba(45,212,191,.18),transparent 70%),radial-gradient(40% 40% at 70% 100%,rgba(251,113,133,.11),transparent 70%)}
 .bgfx:after{content:"";position:absolute;inset:0;background-image:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:64px 64px;-webkit-mask-image:radial-gradient(70% 55% at 50% 0%,#000,transparent 80%);mask-image:radial-gradient(70% 55% at 50% 0%,#000,transparent 80%)}
 html[data-theme="light"] .bgfx:before{opacity:.45}
 .grain{position:fixed;inset:0;z-index:1;pointer-events:none;opacity:.05;mix-blend-mode:overlay;background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>")}
 *{scrollbar-width:thin;scrollbar-color:var(--line2) transparent}

 /* header */
 .top{padding:30px 0 6px}
 .titlerow{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
 .mark{width:34px;height:34px;border-radius:11px;background:var(--grad);display:grid;place-items:center;color:#06101a;font:700 16px "Inter",sans-serif;box-shadow:0 10px 26px -10px var(--a)}
 h1{font:400 38px/1 "Instrument Serif","New York",ui-serif,Georgia,serif;letter-spacing:-.02em}
 .titlerow .sp{flex:1}
 .analink{margin-left:auto;display:inline-flex;align-items:center;gap:8px;font:600 12.5px "Inter",sans-serif;text-decoration:none;color:var(--fg);background:var(--surf);border:1px solid var(--line2);border-radius:999px;padding:8px 15px;opacity:1;backdrop-filter:blur(14px);transition:.2s}
 .analink:before{content:"";width:14px;height:14px;background:linear-gradient(var(--a),var(--a)) 1px 7px/3px 6px no-repeat,linear-gradient(var(--b),var(--b)) 6px 3px/3px 10px no-repeat,linear-gradient(var(--c),var(--c)) 11px 0/3px 13px no-repeat}
 .analink:hover{transform:translateY(-1px);border-color:var(--a)}
 .stamp{font:500 11.5px "JetBrains Mono",ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);margin-top:10px}
 .stamp b{color:var(--fg)}
 .appstamp{display:flex;flex-wrap:wrap;gap:8px;text-transform:none;letter-spacing:0;font:500 12.5px "Inter",sans-serif}
 .appstamp .st{display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:999px;background:var(--surf);border:1px solid var(--line2);backdrop-filter:blur(12px)}
 .appstamp .st b{font-size:15px;font-variant-numeric:tabular-nums}
 .appstamp .dot{width:8px;height:8px;border-radius:50%;display:inline-block}
 .dot.w{background:var(--a)}.dot.p{background:var(--b)}.dot.c{background:var(--faint)}.dot.d{background:var(--c)}
 .mixbar{display:flex;height:6px;border-radius:99px;overflow:hidden;background:var(--soft);margin-top:12px;max-width:520px}
 .mixbar i{display:block;height:100%}.mixbar .w{background:var(--a)}.mixbar .p{background:var(--b)}.mixbar .c{background:var(--faint)}.mixbar .d{background:var(--c)}
 .pill{border-radius:999px;padding:4px 12px;background:var(--surf);border-color:var(--line2);font:600 12px "Inter",sans-serif}
 .pill.live{border-color:color-mix(in srgb,var(--ok) 55%,transparent);color:var(--ok)}
 .pill.live:before{content:"";width:7px;height:7px;border-radius:50%;background:var(--ok);box-shadow:0 0 0 0 var(--ok);animation:lv 2.2s infinite}
 @keyframes lv{70%{box-shadow:0 0 0 7px transparent}100%{box-shadow:0 0 0 0 transparent}}
 .askbar{margin-top:18px}
 .askbar input{background:var(--surf);border:1px solid var(--line2);border-radius:16px;padding:14px 18px;font:400 14.5px "Inter",sans-serif;box-shadow:var(--shadow);backdrop-filter:blur(16px);transition:.2s}
 .askbar input:focus{border-color:var(--a);box-shadow:0 0 0 4px color-mix(in srgb,var(--a) 18%,transparent),var(--shadow)}
 .banner{border-radius:14px;background:var(--surf);border:1px solid color-mix(in srgb,var(--c) 45%,var(--line2));border-left:3px solid var(--c);backdrop-filter:blur(14px)}

 /* sidebar */
 .layout{gap:32px;grid-template-columns:210px minmax(0,1fr)}
 .sbox{background:var(--surf);border:1px solid var(--line2);border-radius:16px;padding:14px 16px;margin-bottom:14px;backdrop-filter:blur(14px)}
 .sbox h4{font:500 10.5px "JetBrains Mono",monospace;letter-spacing:.14em;color:var(--faint)}
 .sidebtn{border-radius:10px;border-color:var(--line2)}
 .chip-btn{border-radius:8px}
 .chip-btn.active{background:var(--soft);border-bottom-color:transparent;box-shadow:inset 0 0 0 1px var(--line2)}
 .side .chip-btn{border-radius:8px}

 /* tabs */
 .tabs{top:8px;margin-top:20px;padding:5px;border:1px solid var(--line2);border-radius:999px;background:color-mix(in srgb,var(--bg) 70%,transparent);backdrop-filter:blur(18px) saturate(1.4);box-shadow:var(--shadow);gap:2px}
 .tab{border:none;border-radius:999px;padding:9px 15px;margin:0;font:500 13px "Inter",sans-serif}
 .tab:hover{background:var(--soft)}
 .tab .tn{background:var(--soft);font:600 11px "JetBrains Mono",monospace}
 .tab.urgent .tn{background:var(--d);color:#fff}
 ${TAB_KEYS.map((k) => ` html[data-tab="${k}"] .tab[data-tab="${k}"]{background:var(--surf2);box-shadow:inset 0 0 0 1px var(--line2),0 6px 18px -8px var(--a);border-bottom-color:transparent}`).join("\n")}

 /* sections and cards */
 section{margin-top:34px}
 h2{font:500 11px "JetBrains Mono",monospace;letter-spacing:.16em;color:var(--mute)}
 .count{font:600 11px "JetBrains Mono",monospace;padding:1px 8px;border-radius:99px;background:var(--soft);color:var(--mute)}
 .cards{gap:10px}
 .card{border-radius:18px;background:var(--surf);border:1px solid var(--line2);box-shadow:var(--shadow);backdrop-filter:blur(16px);animation:cardin .6s cubic-bezier(.2,.8,.2,1) both;transition:border-color .2s,transform .2s,opacity .2s,box-shadow .2s}
 .card:nth-child(2){animation-delay:.04s}.card:nth-child(3){animation-delay:.08s}.card:nth-child(4){animation-delay:.12s}.card:nth-child(5){animation-delay:.16s}.card:nth-child(n+6){animation-delay:.2s}
 @keyframes cardin{from{opacity:0;transform:translateY(14px)}}
 .card:hover,.card.open{border-color:color-mix(in srgb,var(--a) 40%,var(--line2))}
 .card:hover{transform:translateY(-1px)}
 .card:has(.chip.gA){box-shadow:inset 3px 0 0 var(--a),var(--shadow)}
 .card:has(.chip.gB){box-shadow:inset 3px 0 0 var(--b),var(--shadow)}
 .card:has(.chip.gC){box-shadow:inset 3px 0 0 var(--c),var(--shadow)}
 .row{padding:12px 16px;min-height:56px;border-radius:18px}
 .row:hover{background:var(--soft)}
 .card h3{font:650 15.5px "Inter",sans-serif;letter-spacing:-.02em}
 .body{padding:2px 22px 18px 40px}
 .lbl{font:500 10.5px "JetBrains Mono",monospace;letter-spacing:.14em}
 .chip{font:700 11px "JetBrains Mono",monospace;border-radius:7px;padding:2px 8px}
 .gA{background:var(--a);color:#06101a;border-color:var(--a)}
 .gB{color:var(--b);border:1px solid var(--b);background:color-mix(in srgb,var(--b) 12%,transparent)}
 .gC{color:var(--c);border:1px dashed var(--c)}
 .gD,.gF{color:var(--d);border:1px solid transparent}
 .chip.age.old{color:var(--c);border-color:var(--c)}
 .chip.live{background:none;color:var(--mute);border:1px solid var(--line2);font-weight:700}
 .chip.live.fresh{background:var(--ok);color:#04130d;border-color:var(--ok)}
 .chip.live.mid{color:var(--c);border:1px solid var(--c);background:color-mix(in srgb,var(--c) 12%,transparent)}
 .chip.live.old{color:var(--d);border:1px dashed var(--d)}
 .chip.lane{background:none;color:var(--mute);border:1px solid var(--line);font-weight:600}
 .chip.lane.due{background:var(--ok);color:#04130d;border-color:var(--ok)}
 .chip.lane.replied{color:var(--a);border-color:var(--a)}
 .chip.by{background:none;color:var(--mute);border:1px solid var(--line2)}
 .chip.by.soon{color:var(--c);border-color:var(--c)}
 .chip.by.over{background:var(--d);color:#fff;border-color:var(--d)}
 .byline{margin-top:9px;border-left:2px solid var(--line2);padding:2px 0 2px 11px;font-size:13px;color:var(--mute)}
 .byline.soon{border-left-color:var(--c);color:var(--fg)}
 .byline.over{border-left-color:var(--d);color:var(--fg);font-weight:600}
 .liveline,.laneline{margin-top:9px;border-left:2px solid var(--line2);padding:2px 0 2px 11px;font-size:13px;color:var(--mute)}
 .liveline.fresh{border-left-color:var(--ok);color:var(--fg)}
 .liveline.mid{border-left-color:var(--c)}
 .liveline.old{border-left-color:var(--d)}
 .laneline.due{border-left-color:var(--ok);color:var(--fg);font-weight:600}
 .laneline.replied{border-left-color:var(--a);color:var(--fg)}
 .tag{border-radius:99px;background:var(--soft)}
 .stuckline,.cmdresult{border-left-color:var(--a)}
 .doubtline{border-left-color:var(--c);border-radius:10px;background:color-mix(in srgb,var(--c) 8%,transparent)}
 .menupop{background:var(--surf2);border-radius:14px;backdrop-filter:blur(18px)}

 /* buttons */
 .act{border-radius:10px;padding:6px 14px;font:600 12.5px "Inter",sans-serif;background:var(--soft);border-color:var(--line2)}
 .act:hover{border-color:var(--a);background:color-mix(in srgb,var(--a) 10%,transparent)}
 .act.work,.act.send{background:var(--grad);border:none;color:#06101a;box-shadow:0 8px 22px -10px var(--a)}
 .act.work:hover,.act.send:hover{opacity:1;filter:brightness(1.08);transform:translateY(-1px)}
 .act.work.queued,.act.work.dispatched,.act.work.running,.act.work.claudedone{background:var(--soft);color:var(--fg);border:1px solid var(--a);box-shadow:none}
 .copybtn{background:var(--grad);color:#06101a;border-radius:8px;font-weight:700}
 .ctlbtn{border-radius:8px}

 /* chat, mail, copy, steps */
 .chatbtn{border-radius:10px;background:var(--soft)}
 .chatpanel{background:var(--soft);border-radius:14px}
 .cardask input{background:var(--surf);border-radius:10px}
 .quick button{border-radius:99px;background:var(--surf)}
 .mail,.copybox{border-radius:14px;background:var(--soft);border-color:var(--line2)}
 .copyhead,.mailrow .k{font-family:"JetBrains Mono",monospace;letter-spacing:.12em}
 .steps input{border-radius:6px;border-color:var(--faint)}
 .steps input:checked{background:var(--grad);border-color:transparent}
 .steps input:checked::after{border-color:#06101a}
 .steps .stepn{font-family:"JetBrains Mono",monospace}

 /* panels, tables, rows */
 .panel,.deadlines{background:var(--surf);border:1px solid var(--line2);border-radius:16px;backdrop-filter:blur(14px)}
 .aprow{border-radius:14px;background:var(--surf);border-color:var(--line2)}
 .aprow.new{border-color:var(--a)}
 .aprow .aps{background:var(--soft)}
 .dayrep{border-radius:16px;background:var(--surf);border-color:var(--line2)}
 .rtab th{font:500 10.5px "JetBrains Mono",monospace;letter-spacing:.1em;text-transform:uppercase;color:var(--faint)}
 .rst{border-radius:99px}
 .rst-blocked,.rst-error,.rst-http,.rst-failed,.rst-degraded{background:var(--d);border-color:var(--d);color:#fff}
 .toast{background:var(--surf2);color:var(--fg);border:1px solid var(--line2);border-radius:14px;backdrop-filter:blur(18px);box-shadow:var(--shadow)}
 .coming h3{font-family:"JetBrains Mono",monospace;letter-spacing:.14em}
 .none{color:var(--mute)}

 /* creative suggestion (cold segment): drawn from creative-brief.md */
 .creative{margin-top:14px;padding:16px 18px;border-radius:16px;background:linear-gradient(135deg,color-mix(in srgb,var(--a) 9%,transparent),color-mix(in srgb,var(--b) 6%,transparent));border:1px solid color-mix(in srgb,var(--a) 35%,var(--line2))}
 .chead{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
 .clabel{font:500 10.5px "JetBrains Mono",monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--a)}
 .fmtbadge{font:600 12px "Inter",sans-serif;padding:3px 11px;border-radius:99px;background:var(--grad);color:#06101a}
 .pend{font:600 11px "JetBrains Mono",monospace;padding:3px 9px;border-radius:99px;background:color-mix(in srgb,var(--c) 18%,transparent);color:var(--c)}
 .cwhy{margin:8px 0 0;color:var(--mute);font-size:13px;max-width:70ch}
 .cgrid{display:flex;gap:16px;align-items:flex-start;margin-top:12px;flex-wrap:wrap}
 .cprev{flex:0 0 auto;display:block;width:300px;border-radius:12px;overflow:hidden;border:1px solid var(--line2);box-shadow:var(--shadow);transition:.2s}
 .cprev:hover{transform:translateY(-2px);border-color:var(--a)}.cprev img{display:block;width:100%;height:auto}
 .cpkg{list-style:none;padding:0;margin:0;flex:1;min-width:240px;display:grid;gap:7px}
 .cpkg li{display:flex;gap:10px;align-items:flex-start;font-size:13px;padding:8px 10px;border-radius:10px;background:var(--soft)}
 .cpkg .st{flex:none;font:600 10.5px "JetBrains Mono",monospace;letter-spacing:.06em;text-transform:uppercase;padding:2px 8px;border-radius:99px}
 .cpkg .built .st{background:color-mix(in srgb,var(--ok) 18%,transparent);color:var(--ok)}
 .cpkg .yours .st{background:color-mix(in srgb,var(--c) 20%,transparent);color:var(--c)}
 .cscript{margin-top:12px}.cscript summary{font:600 12.5px "Inter",sans-serif;color:var(--fg)}
 .stbl{width:100%;border-collapse:collapse;margin-top:8px;font-size:12.5px}
 .stbl th{font:500 10px "JetBrains Mono",monospace;letter-spacing:.1em;text-transform:uppercase;color:var(--faint);text-align:left;padding:0 8px 6px;border-bottom:1px solid var(--line2)}
 .stbl td{padding:8px;border-bottom:1px solid var(--line);vertical-align:top}
 .stbl td.t{white-space:nowrap;font:500 11.5px "JetBrains Mono",monospace;color:var(--b)}.stbl td.say{color:var(--fg)}
 .rec{margin:8px 0 0;font-size:12px;color:var(--mute)}
 .paper{margin-top:8px;display:flex;gap:12px;align-items:flex-start;padding:14px 16px;border-radius:12px;background:#fbf7ec;color:#2b2a35;border:1px solid #e8dfc4;box-shadow:inset 0 0 0 1px #fff8}
 .paper pre{margin:0;flex:1;white-space:pre-wrap;font:400 15px/1.7 "Instrument Serif","New York",Georgia,serif}
 .cbefore{margin:12px 0 0;padding-left:18px;color:var(--mute);font-size:12.5px}.cbefore li{margin:2px 0}
 @media (max-width:880px){.layout{grid-template-columns:1fr}.tabs{border-radius:18px}}
 @media (prefers-reduced-motion:reduce){.card,.pill.live:before{animation:none!important}}
</style></head><body>
<div class="bgfx" aria-hidden="true"></div><div class="grain" aria-hidden="true"></div>
<div class="top">
  <div class="titlerow">
    <span class="mark">J</span><h1>JobOps</h1>
    ${livePill}
    <a href="/worknow" class="analink" title="What needs hands right now: referral windows passed, backups, replies, closing and stale drafts">Work now${workNowN ? ` (${workNowN})` : ""}</a>
    <a href="/analytics" class="analink" title="Charts for the whole pipeline">Analytics</a>
  </div>
  <div class="stamp"><b>${open.length}</b> open · ${TODAY()}</div>
  <div class="stamp appstamp" title="Counted from applications/tracker.md, one row per company. The 'Cards done' toggle below counts board cards you ticked, which includes leads you passed on, so the two numbers differ on purpose."><span class="st"><b>${apps.applied}</b> applied</span><span class="st"><i class="dot w"></i><b>${apps.waiting}</b> waiting</span><span class="st"><i class="dot p"></i><b>${apps.inPlay}</b> in play</span><span class="st"><i class="dot c"></i><b>${apps.closed}</b> closed</span><span class="st"><i class="dot d"></i><b>${apps.drafted}</b> drafted</span>${apps.folderOnly ? `<span class="st"><b>${apps.folderOnly}</b> no tracker row</span>` : ""}</div>
  <div class="mixbar" aria-hidden="true"><i class="w" style="flex:${apps.waiting}"></i><i class="p" style="flex:${apps.inPlay}"></i><i class="c" style="flex:${apps.closed}"></i><i class="d" style="flex:${apps.drafted}"></i></div>
  ${askBox}
  ${banner}
  ${deadlinePanel}
</div>
<div class="layout">
<aside class="side" aria-label="Board options">
  <section class="sbox">
    <h4>Filter<span id="fcount"></span></h4>
    ${filters}
  </section>
  <section class="sbox">
    <h4>Show</h4>
    <label class="sw"><input type="checkbox" id="showdone"${finished ? "" : " disabled"}><span>Cards done</span><span class="n" id="ndone">${finished}</span></label>
    <label class="sw"><input type="checkbox" id="showdismissed"${dismissedCount ? "" : " disabled"}><span>Dismissed</span><span class="n" id="ndismissed">${dismissedCount}</span></label>
    <label class="sw"><input type="checkbox" id="showapplied"><span>Applied</span><span class="n" id="napplied">${apps.applied}</span></label>
    <label class="sw"><input type="checkbox" id="showpassed"><span>Passed</span><span class="n" id="npassed">${passedRows().length}</span></label>
    <label class="sw" title="Day-by-day JobOps run reports. The number is host problems in the latest run."><input type="checkbox" id="showreport"><span>Daily report</span><span class="n" id="nreport">${reportBadCount()}</span></label>
  </section>
  <section class="sbox">
    <h4>Appearance</h4>
    <button id="themebtn" class="sidebtn" title="Switch between white and black">◐ Switch theme</button>
  </section>
  <details class="sbox help">
    <summary>How this works</summary>
    <div class="helptext">
      <p><b>Each row is one job or task.</b> Click a row to open it. The grade (A best) is on the left.</p>
      <p><b>Work it</b> asks Claude to research, tailor and draft. It never sends or submits anything for you.</p>
      <p><b>Checkboxes are things only you can do</b> (review, send, pass). Ticking the last one records it in your tracker, and Undo reverses it.</p>
      <p><b>The ⋯ menu</b> on a row marks it seen or removes it from this board. That never touches your files.</p>
      <p><b>Keys:</b> the number keys switch tabs, and the arrow keys move along the tab bar.</p>
    </div>
  </details>
</aside>
<main class="main">
<section id="appliedpanel" aria-label="Applied jobs"></section>
<section id="passedpanel" aria-label="Passed jobs"></section>
<section id="reportpanel" aria-label="Daily report">${renderReport(REPORT_HINT, REPORT_EMPTY)}</section>
<div class="tabs" role="tablist" aria-label="Board views">${tabBar}</div>
<datalist id="tagpresets">${TAG_PRESETS.map((t) => `<option value="${esc(t)}">`).join("")}</datalist>
${body}
<p class="none allclear-msg">Everything on the board is done. Nothing is waiting on you.</p>
</main>
</div>
<div class="toast" id="toast"></div>
<script>
const toast = (m) => { const t = document.getElementById("toast");
  t.textContent = m; t.classList.add("show"); clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove("show"), 2600); };

const post = (u, b) => fetch(u, { method:"POST", headers:{"content-type":"application/json"},
  body: JSON.stringify(b) }).then(r => r.json());

let wasLive = ${sess.live ? "true" : "false"};
const escHtml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
let pendingList = ${JSON.stringify(pending.map((x) => x.company))};
const renderBanner = () => {
  let el = document.querySelector(".banner");
  if (!pendingList.length) { if (el) el.remove(); return; }
  const tail = wasLive
    ? \`A session <b>is</b> listening — say <code>run intents</code> to have it pick these up now.\`
    : \`Nothing is listening right now: open a Claude session and say <code>run intents</code> (or anything at all, it runs at session start).\`;
  const html = \`<b>\${pendingList.length} queued for Claude</b> — \${pendingList.map(escHtml).join(", ")}. \${tail}\`;
  if (el) { el.innerHTML = html; return; }
  el = document.createElement("div"); el.className = "banner"; el.innerHTML = html;
  document.querySelector(".top").appendChild(el);
};

// --- tabs: one view at a time ---
const TABS = ${JSON.stringify(TAB_KEYS)};
const setTab = (t, opts) => {
  opts = opts || {};
  if (TABS.indexOf(t) < 0) return;
  document.documentElement.dataset.tab = t;
  document.querySelectorAll(".tab").forEach((b) => {
    const on = b.dataset.tab === t;
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
  if (opts.persist !== false) {
    try { localStorage.setItem("jobops-tab", JSON.stringify({ t: t, d: new Date().toDateString() })); } catch (e) {}
    try { history.replaceState(null, "", "#" + t); } catch (e) {}
  }
  if (opts.scroll !== false && window.scrollY > 0) {
    const panel = document.getElementById("s-" + t);
    if (panel) panel.scrollIntoView({ block: "start" });
  }
};
document.addEventListener("click", (e) => {
  const tb = e.target.closest(".tab");
  if (tb) { setTab(tb.dataset.tab); return; }
  const lk = e.target.closest("[data-tab-link]");
  if (lk) { e.preventDefault(); setTab(lk.dataset.tabLink); return; }
  // A link to a card (the deadlines panel) has to open the tab that card lives in first.
  const a = e.target.closest('a[href^="#card-"]');
  if (a) {
    const c = document.getElementById(a.getAttribute("href").slice(1));
    if (c) {
      e.preventDefault();
      const p = c.closest(".tabpanel");
      if (p) setTab(p.dataset.tab, { scroll: false });
      c.scrollIntoView({ block: "center" });
    }
  }
});
document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t.matches && t.matches("input,textarea,select,[contenteditable]")) return;
  const tabs = [...document.querySelectorAll(".tab")];
  if (!tabs.length) return;
  const cur = tabs.findIndex((b) => b.dataset.tab === document.documentElement.dataset.tab);
  let n = -1;
  const inBar = t.closest && t.closest(".tabs");
  if (e.key === "ArrowRight" && inBar) n = (cur + 1) % tabs.length;
  else if (e.key === "ArrowLeft" && inBar) n = (cur - 1 + tabs.length) % tabs.length;
  else if (/^[1-9]$/.test(e.key) && +e.key <= tabs.length) n = +e.key - 1;
  // Move focus only when arrowing along the bar; a number key from anywhere should not draw a focus ring.
  if (n >= 0) { e.preventDefault(); setTab(tabs[n].dataset.tab); if (inBar) tabs[n].focus({ preventScroll: true }); }
});
window.addEventListener("hashchange", () => { const h = location.hash.slice(1); if (TABS.indexOf(h) > -1) setTab(h); });
setTab(document.documentElement.dataset.tab, { persist: false, scroll: false });

// Filter state: empty kind/grade sets mean "no restriction" (the "All" chip).
const filterState = { kinds: new Set(), grades: new Set(), stuckOnly: false };

const applyFilters = () => {
  document.querySelectorAll(".card").forEach((c) => {
    const okKind = !filterState.kinds.size || filterState.kinds.has(c.dataset.fkind);
    const okGrade = !filterState.grades.size || filterState.grades.has(c.dataset.grade);
    const okStuck = !filterState.stuckOnly || c.dataset.stuck === "1";
    c.classList.toggle("filtered-out", !(okKind && okGrade && okStuck));
  });
  const nOn = filterState.kinds.size + filterState.grades.size + (filterState.stuckOnly ? 1 : 0);
  const fc = document.getElementById("fcount");
  if (fc) fc.textContent = nOn ? " (" + nOn + " on)" : "";
  recount();
};

const recount = () => {
  const showDone = document.body.classList.contains("show-done");
  const showDismissed = document.body.classList.contains("show-dismissed");
  document.querySelectorAll("section").forEach(s => {
    const cards = [...s.querySelectorAll(".card")];
    const visible = cards.filter(c => !c.classList.contains("filtered-out"));
    const left = visible.filter(c => !c.classList.contains("done") && !c.classList.contains("dismissed")).length;
    s.querySelector(".count").textContent = left;
    s.classList.toggle("allclear", left === 0);
    const shown = visible.filter(c =>
      (showDone || !c.classList.contains("done")) && (showDismissed || !c.classList.contains("dismissed"))).length;
    s.classList.toggle("filtered-empty", shown === 0);
  });
  const visibleCards = [...document.querySelectorAll(".card")].filter(c => !c.classList.contains("filtered-out"));
  const doneCards = visibleCards.filter(c => c.classList.contains("done"));
  const dismissedCards = visibleCards.filter(c => c.classList.contains("dismissed") && !c.classList.contains("done"));
  const open = visibleCards.length - doneCards.length - dismissedCards.length;
  document.querySelector(".stamp b").textContent = open;
  document.body.classList.toggle("empty", open === 0);
  // The Done / Dismissed switches live in the sidebar and only mean something when there is something to show.
  const nd = document.getElementById("ndone"), nx = document.getElementById("ndismissed");
  const sd = document.getElementById("showdone"), sx = document.getElementById("showdismissed");
  if (nd && sd) { nd.textContent = doneCards.length; sd.disabled = doneCards.length === 0 && !showDone; }
  if (nx && sx) { nx.textContent = dismissedCards.length; sx.disabled = dismissedCards.length === 0 && !showDismissed; }
  // Keep each tab's badge honest as cards are ticked or removed, without a reload.
  document.querySelectorAll(".tab").forEach((b) => {
    const panel = document.getElementById("s-" + b.dataset.tab);
    if (!panel || b.dataset.tab === "report") return;
    const n = [...panel.querySelectorAll(".card")].filter((c) => !c.classList.contains("done") && !c.classList.contains("dismissed")).length;
    b.querySelector(".tn").textContent = n;
    if (!n) b.classList.remove("urgent");
  });
};

document.addEventListener("click", (e) => {
  const chip = e.target.closest(".chip-btn");
  if (!chip) return;
  const group = chip.closest(".chipgroup").dataset.group;
  if (group === "stuck") {
    chip.classList.toggle("active");
    filterState.stuckOnly = chip.classList.contains("active");
    applyFilters();
    return;
  }
  const set = group === "kind" ? filterState.kinds : filterState.grades;
  const groupEl = chip.closest(".chipgroup");
  if (chip.dataset.value === "") {
    set.clear();
    groupEl.querySelectorAll(".chip-btn").forEach(b => b.classList.remove("active"));
    chip.classList.add("active");
  } else {
    groupEl.querySelector('[data-value=""]').classList.remove("active");
    chip.classList.toggle("active");
    for (const v of chip.dataset.value.split(",")) chip.classList.contains("active") ? set.add(v) : set.delete(v);
    if (!set.size) groupEl.querySelector('[data-value=""]').classList.add("active");
  }
  applyFilters();
});

document.addEventListener("change", async (e) => {
  if (e.target.type !== "checkbox" || !e.target.closest(".card")) return;
  const card = e.target.closest(".card");
  const j = await post("/api/check", { id: card.dataset.id, step: +e.target.dataset.step, checked: e.target.checked });
  card.querySelector(".prog").textContent = j.total ? j.hit + "/" + j.total : "";
  if (j.fired) { card.querySelector(".fired").textContent = j.fired; toast(j.fired); }
  if (j.applied) renderApplied(j.applied);
  if (j.passed) renderPassed(j.passed);
  if (j.complete && !document.body.classList.contains("show-done")) {
    // Let the tick register visually, then the card leaves the board.
    card.classList.add("leaving");
    setTimeout(() => { card.classList.remove("leaving"); card.classList.add("done"); recount(); }, 420);
  } else {
    card.classList.toggle("done", !!j.complete);
    recount();
  }
});

// --- the ask bar ---
const sendAsk = async () => {
  const input = document.getElementById("askinput");
  const btn = document.getElementById("asksend");
  const text = input.value.trim();
  if (!text || input.disabled) return;
  btn.disabled = true;
  const j = await post("/api/ask", { text });
  btn.disabled = false;
  if (j.ok) input.value = "";
  toast(j.msg);
};
document.addEventListener("click", (e) => { if (e.target.id === "asksend") sendAsk(); });
document.addEventListener("change", (e) => { if (e.target.id === "rbad") document.getElementById("reportpanel").classList.toggle("onlybad", e.target.checked); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.id === "askinput") sendAsk();
  // A per-card ask box submits on Enter too; the box only exists while a session is live.
  if (e.key === "Enter" && e.target.closest(".cardask")) e.target.nextElementSibling.click();
});

// --- one conversation per job ---
// A thread is the ask / Work-it commands made from that card, in order: what was asked and what
// the session answered. It is read from /api/live every couple of seconds, so a reply written by
// the session shows up on the card it is about without a reload.
const mdLite = (t) => escHtml(t).replace(/\\*\\*(.+?)\\*\\*/g, "<strong>$1</strong>").replace(/\`(.+?)\`/g, "<code>$1</code>").replace(/\\n/g, "<br>");
const msgHtml = (m) => {
  let h = '<div class="msg you"><div class="who">You</div><div class="txt">' + mdLite(m.q) + '</div></div>';
  if (m.status === "done") h += '<div class="msg claude"><div class="who">Claude</div><div class="txt">' + mdLite(m.result || "Done.") + '</div></div>';
  else if (m.status === "failed") h += '<div class="msg fail"><div class="who">Claude</div><div class="txt">' + mdLite(m.result || "That did not work.") + '</div></div>';
  else h += '<div class="msg wait"><div class="who">Claude</div><div class="txt">' + (m.status === "running" ? "Working on it…" : "Waiting for Claude to pick this up…") + '</div></div>';
  return h;
};
const renderThreads = (threads) => {
  document.querySelectorAll(".card").forEach((card) => {
    const box = card.querySelector(".thread");
    if (!box) return;
    const msgs = threads[card.dataset.id] || [];
    const html = msgs.map(msgHtml).join("");
    if (box._html !== html) { box.innerHTML = html; box._html = html; }
    const n = card.querySelector(".chatbtn .n");
    if (n) n.textContent = msgs.length ? String(msgs.length) : "";
    // A job that already has a conversation opens it, so an answer is never hidden behind a click.
    if (msgs.length && !card._chatSeen) { card._chatSeen = true; card.querySelector(".chat").classList.add("open"); card.classList.add("open"); }
  });
};
document.addEventListener("click", (e) => {
  const cb = e.target.closest(".chatbtn");
  if (cb) {
    if (cb.disabled) return;
    const chat = cb.closest(".chat");
    chat.classList.toggle("open");
    if (chat.classList.contains("open")) chat.querySelector(".cardask input").focus();
    return;
  }
  const qb = e.target.closest(".quick button");
  if (qb) {
    const inp = qb.closest(".chatpanel").querySelector(".cardask input");
    if (!inp.disabled) { inp.value = qb.dataset.text; inp.focus(); }
  }
});
const themeBtn = document.getElementById("themebtn");
if (themeBtn) themeBtn.addEventListener("click", () => {
  const d = document.documentElement;
  const next = d.dataset.theme === "dark" ? "light" : "dark";
  d.dataset.theme = next;
  try { localStorage.setItem("jobops-theme", next); } catch (err) {}
});

// --- keep the LIVE pill and in-flight commands honest without a reload ---
// The pill is the age of a heartbeat, so it has to be re-read rather than remembered. This also
// walks a card's Work-it button through claimed -> done as the session actually gets there.
const refresh = async () => {
  let s; try { s = await fetch("/api/live").then(r => r.json()); } catch { return; }
  renderThreads(s.threads || {});
  const pill = document.getElementById("livepill");
  if (pill) {
    pill.className = "pill " + (s.live ? "live" : "dead");
    pill.innerHTML = s.live ? "● LIVE <b>listening</b>" : "○ not live";
    pill.title = s.live ? (s.note || "") : (s.reason || "");
  }
  // A session going live or dying changes which controls make sense, and the honest way to
  // re-derive that is a reload rather than trying to patch every disabled attribute by hand.
  if (s.live !== wasLive) { wasLive = s.live; location.reload(); return; }

  for (const [id, c] of Object.entries(s.cards || {})) {
    const card = document.querySelector('.card[data-id="' + CSS.escape(id) + '"]');
    if (!card) continue;
    const btn = card.querySelector("button.act.work");
    if (btn) {
      btn.classList.remove("dispatched", "running", "claudedone");
      if (c.status === "pending") { btn.classList.add("dispatched"); btn.textContent = "sent to Claude ✓"; }
      else if (c.status === "running") { btn.classList.add("running"); btn.textContent = "Claude is on it…"; }
      else if (c.status === "done") { btn.classList.add("claudedone"); btn.textContent = "done by Claude ✓"; }
      else if (c.status === "failed") { btn.classList.add("claudedone"); btn.textContent = "Claude hit a problem"; }
    }
    if (c.status === "done" || c.status === "failed") {
      let line = card.querySelector(".cmdresult");
      if (!line) {
        line = document.createElement("p");
        line.className = "cmdresult";
        (card.querySelector(".btns") || card).insertAdjacentElement("afterend", line);
      }
      card.classList.add("open");
      line.classList.toggle("failed", c.status === "failed");
      line.textContent = c.result || (c.status === "failed" ? "failed, no reason given" : "done");
    }
  }
};
setInterval(refresh, 2500);
const INITIAL_THREADS = ${JSON.stringify(threadsFor()).replace(/</g, "\\u003c")};
renderThreads(INITIAL_THREADS);

// --- Applied / Passed: both lists are derived from the repo, re-read whenever they can have changed ---
// Applied is applications/tracker.md; Passed is the [x] lines of inbox/leads.md. Nothing is kept
// here, so a tick that writes either file moves the job across with no hand edit.
const LISTS = {
  applied: { panel: "appliedpanel", n: "napplied", title: "Applied", seen: null, toast: " moved to Applied",
    hint: "Everything that has gone out, newest first, read from applications/tracker.md. A job lands here the moment you tick its last step; Undo takes it back out.",
    empty: "Nothing has been applied to yet." },
  passed: { panel: "passedpanel", n: "npassed", title: "Passed", seen: null, toast: " moved to Passed",
    hint: "Leads you passed on, newest first, read from the [x] lines in inbox/leads.md. Ticking 'Passing on this one' puts a job here; Undo puts it back on the board.",
    empty: "You have not passed on anything yet." },
};
const renderList = (kind, list) => {
  const L = LISTS[kind], panel = document.getElementById(L.panel);
  if (!panel) return;
  const fresh = new Set(L.seen ? list.filter((r) => L.seen.indexOf(r.id) < 0).map((r) => r.id) : []);
  panel.innerHTML = '<div class="shead"><h2>' + L.title + '</h2><span class="count">' + list.length + '</span></div>'
    + '<p class="hint">' + L.hint + '</p>'
    + (list.length ? list.map((r) =>
      '<div class="aprow' + (fresh.has(r.id) ? " new" : "") + '"><span class="apd">' + escHtml(r.date) + '</span>'
      + '<span class="apc" title="' + escHtml(r.company) + '">' + escHtml(r.company) + (r.grade ? ' · ' + escHtml(r.grade) : "") + '</span>'
      + '<span class="apr" title="' + escHtml(r.role) + '">' + escHtml(r.role) + '</span>'
      + '<span class="aps">' + escHtml(r.status) + '</span>'
      + '<span class="apf">' + (r.followUp ? "chase " + escHtml(r.followUp) : "") + '</span>'
      + (r.folder ? '<button class="act" data-action="reveal" data-target="' + escHtml(r.folder) + '">Folder</button>' : "")
      + '</div>').join("") : '<p class="hint">' + L.empty + '</p>');
  L.seen = list.map((r) => r.id);
  const n = document.getElementById(L.n); if (n) n.textContent = list.length;
  if (kind === "applied") { const st = document.querySelector(".appstamp b"); if (st) st.textContent = list.length; }
  if (fresh.size) toast(fresh.size + L.toast);
};
const renderApplied = (list) => renderList("applied", list);
const renderPassed = (list) => renderList("passed", list);
const loadLists = async () => {
  try { renderApplied(await fetch("/api/applied").then((r) => r.json())); renderPassed(await fetch("/api/passed").then((r) => r.json())); } catch (e) {}
};
renderApplied(${JSON.stringify(appliedRows()).replace(/</g, "\\u003c")});
renderPassed(${JSON.stringify(passedRows()).replace(/</g, "\\u003c")});
setInterval(loadLists, 10000);
const setView = (kind, on) => {
  // One view at a time: showing Applied hides Passed and the other way round.
  for (const k of ["applied", "passed", "report"]) {
    const want = k === kind && on;
    document.body.classList.toggle("show-" + k, want);
    const cb = document.getElementById("show" + k); if (cb) cb.checked = want;
  }
  try { localStorage.setItem("jobops-view", on ? kind : ""); } catch (e) {}
};
try { const v = localStorage.getItem("jobops-view"); if (v) setView(v, true); } catch (e) {}

document.addEventListener("change", (e) => {
  if (e.target.id === "showapplied") { setView("applied", e.target.checked); if (e.target.checked) loadLists(); }
  if (e.target.id === "showreport") setView("report", e.target.checked);
  if (e.target.id === "showpassed") { setView("passed", e.target.checked); if (e.target.checked) loadLists(); }
  if (e.target.id === "showdone") { document.body.classList.toggle("show-done", e.target.checked); recount(); }
  if (e.target.id === "showdismissed") { document.body.classList.toggle("show-dismissed", e.target.checked); recount(); }
});

// Open / close a row. His choice is remembered: opening writes "expanded", closing writes the
// older "minimized" flag, and the server lets either one beat the default (open only in Do now).
const setOpen = async (card, on) => {
  card.classList.toggle("open", on);
  const row = card.querySelector(".row");
  row.setAttribute("aria-expanded", on ? "true" : "false");
  row.title = on ? "Click to close" : "Click to open";
  await post("/api/mark", { id: card.dataset.id, field: "expanded", value: on });
  await post("/api/mark", { id: card.dataset.id, field: "minimized", value: !on });
};
document.addEventListener("click", (e) => {
  const row = e.target.closest(".row");
  if (!row || e.target.closest("button, a, input, .menu")) return;
  const card = row.closest(".card");
  setOpen(card, !card.classList.contains("open"));
});
document.addEventListener("keydown", (e) => {
  const t = e.target;
  if ((e.key === "Enter" || e.key === " ") && t.classList && t.classList.contains("row")) {
    e.preventDefault();
    const card = t.closest(".card");
    setOpen(card, !card.classList.contains("open"));
  }
});
// The "more" menu closes when you pick something or click anywhere else.
document.addEventListener("click", (e) => {
  document.querySelectorAll("details.menu[open]").forEach((m) => { if (!m.contains(e.target)) m.removeAttribute("open"); });
});



// Per-card menu: seen (fade) and remove from the board (recoverable), plus restore.
document.addEventListener("click", async (e) => {
  const ctl = e.target.closest(".ctlbtn");
  if (ctl) {
    const card = ctl.closest(".card");
    const menu = ctl.closest(".menu");
    if (menu) menu.removeAttribute("open");
    if (card && ctl.dataset.action === "seen") {
      const on = !card.classList.contains("seen");
      card.classList.toggle("seen", on);
      ctl.textContent = on ? "Mark as not seen" : "Mark as seen (fades it)";
      await post("/api/mark", { id: card.dataset.id, field: "seen", value: on });
    } else if (card && ctl.dataset.action === "pass") {
      const r = await post("/api/pass", { id: card.dataset.id });
      if (r && r.ok) { card.classList.add("leaving"); setTimeout(() => location.reload(), 350); }
      else alert("Could not pass: " + ((r && r.text) || "write failed"));
    } else if (card && ctl.dataset.action === "dismiss") {
      card.classList.add("leaving");
      await post("/api/mark", { id: card.dataset.id, field: "dismissed", value: true });
      setTimeout(() => { card.classList.remove("leaving"); card.classList.add("dismissed"); recount(); }, 320);
    }
    return;
  }
  const restore = e.target.closest('button.act.restore');
  if (restore) {
    const card = restore.closest(".card");
    await post("/api/mark", { id: card.dataset.id, field: "dismissed", value: false });
    card.classList.remove("dismissed");
    restore.remove();
    recount();
  }
});

document.addEventListener("click", async (e) => {
  const cb = e.target.closest("button.copybtn");
  if (cb) {
    await navigator.clipboard.writeText(cb.dataset.copy);
    const orig = cb.textContent;
    cb.textContent = "Copied ✓"; cb.classList.add("copied");
    toast("Copied to clipboard");
    setTimeout(() => { cb.textContent = orig; cb.classList.remove("copied"); }, 1800);
    return;
  }
  const b = e.target.closest("button.act");
  if (!b) return;
  const card = b.closest(".card");
  if (b.dataset.action === "work") {
    if (b.classList.contains("queued") || b.classList.contains("claudedone")
        || b.classList.contains("dispatched") || b.classList.contains("running")) return;
    b.disabled = true;
    const j = await post("/api/work", { id: card.dataset.id, company: b.dataset.company, kind: b.dataset.kind });
    b.disabled = false;
    if (j.dispatched) {
      b.classList.add("dispatched"); b.textContent = "sent to Claude ✓";
    } else {
      b.classList.add("queued"); b.textContent = "queued for Claude ✓";
      pendingList.push(b.dataset.company); renderBanner();
    }
    toast(j.msg);
  } else if (b.dataset.action === "cardask") {
    const input = b.previousElementSibling;
    const text = input.value.trim();
    if (!text) return;
    b.disabled = true;
    const j = await post("/api/ask", { text, id: card.dataset.id, company: card.querySelector("h3").textContent });
    b.disabled = false;
    if (j.ok) { input.value = ""; refresh(); }
    toast(j.msg);
  } else if (b.dataset.action === "undo") {
    if (!confirm("Undo this card? This restores the tracker/leads.md line it changed and reopens the GitHub issue if it closed one, then puts the card back as active.")) return;
    const j = await post("/api/undo", { id: card.dataset.id });
    toast(j.restored);
    if (j.applied) renderApplied(j.applied);
    if (j.passed) renderPassed(j.passed);
    card.classList.remove("done");
    card.querySelectorAll('input[type="checkbox"]').forEach((cb) => (cb.checked = false));
    card.querySelector(".fired").textContent = "";
    const liCount = card.querySelectorAll("li").length;
    card.querySelector(".prog").textContent = liCount ? "0/" + liCount : "";
    b.remove();
    recount();
  } else {
    const j = await post("/api/open", { target: b.dataset.target, reveal: b.dataset.action === "reveal" });
    toast(j.msg);
  }
});

// Tag remove — click the × on any chip.
document.addEventListener("click", async (e) => {
  const x = e.target.closest("button.tagx");
  if (!x) return;
  const card = x.closest(".card");
  await post("/api/tag", { id: card.dataset.id, action: "remove", tag: x.dataset.tag });
  x.closest(".tag").remove();
});

// Tag add — type into the "+ label" box and hit Enter.
document.addEventListener("keydown", async (e) => {
  if (e.key !== "Enter" || !e.target.matches(".tagadd input")) return;
  const val = e.target.value.trim();
  if (!val) return;
  const card = e.target.closest(".card");
  await post("/api/tag", { id: card.dataset.id, action: "add", tag: val });
  const chip = document.createElement("span");
  chip.className = "tag";
  chip.innerHTML = escHtml(val) + '<button class="tagx" data-tag="' + val.replace(/"/g, "&quot;") + '" title="remove">×</button>';
  e.target.closest(".tags").insertBefore(chip, e.target.closest(".tagadd"));
  e.target.value = "";
});
</script></body></html>`;
}

// ---------------------------------------------------------------------------
// Session-side CLI — the half a Claude session drives. Runs and exits before any server starts.
// ---------------------------------------------------------------------------
const SUB = argv[0] && !argv[0].startsWith("--") ? argv[0] : null;
if (SUB) {
  const has = (n) => argv.includes(`--${n}`);
  const arg1 = argv[1];

  if (SUB === "live") {
    writeJSON(SESSION, {
      pid: process.pid, started: new Date().toISOString(), beat: new Date().toISOString(),
      note: flag("note", "listening"),
    });
    if (!existsSync(CQUEUE)) writeJSON(CQUEUE, { commands: [] });
    console.log("session registered — now arm the Monitor over scripts/watch-queue.mjs (persistent),");
    console.log("or the heartbeat goes stale in 30s and every Claude-backed button greys out again.");
    process.exit(0);
  }

  if (SUB === "offline") {
    if (existsSync(SESSION)) unlinkSync(SESSION);
    console.log("session deregistered — board buttons are disabled again");
    process.exit(0);
  }

  if (SUB === "status") {
    const sess = session();
    const q = loadCQueue();
    const by = (st) => q.commands.filter((c) => c.status === st).length;
    console.log(sess.live ? `LIVE — beat ${sess.age}s ago · ${sess.note || ""}` : `not live — ${sess.reason}`);
    console.log(`queue: ${by("pending")} pending · ${by("running")} running · ${by("done")} done · ${by("failed")} failed`);
    process.exit(0);
  }

  if (SUB === "next") {
    const pend = loadCQueue().commands.filter((c) => c.status === "pending");
    if (has("json")) console.log(JSON.stringify(pend, null, 2));
    else if (!pend.length) console.log("nothing pending");
    else for (const c of pend) console.log(`${c.id} :: ${c.cmd}${c.args ? " " + c.args : ""}`);
    process.exit(0);
  }

  if (SUB === "claim" || SUB === "done") {
    const q = loadCQueue();
    const c = q.commands.find((x) => x.id === arg1);
    if (!c) { console.error(`no command ${arg1}`); process.exit(1); }
    if (SUB === "claim") { c.status = "running"; c.claimed = new Date().toISOString(); }
    else {
      c.status = has("failed") ? "failed" : "done";
      const rf = flag("result-file", "");
      c.result = rf ? readFileSync(rf, "utf8").trim() : flag("result", "");
      c.finished = new Date().toISOString();
    }
    writeJSON(CQUEUE, q);
    console.log(`${arg1} → ${c.status}${c.result ? `: ${c.result}` : ""}`);
    process.exit(0);
  }

  console.error(`unknown subcommand: ${SUB}`);
  console.error("expected one of: live offline next claim done status");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Serve — 127.0.0.1 only
// ---------------------------------------------------------------------------
const json = (res, o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };

const server = createServer(async (req, res) => {
  if (req.method === "POST") {
    let raw = ""; for await (const c of req) raw += c;
    const b = JSON.parse(raw || "{}");

    if (req.url === "/api/check") {
      const done = readJSON(STATE, { steps: {}, complete: {}, undo: {} });
      done.steps ||= {}; done.complete ||= {}; done.undo ||= {};
      (done.steps[b.id] ||= {})[b.step] = b.checked;
      if (!b.checked) delete done.steps[b.id][b.step];

      const item = buildItems().find((i) => i.id === b.id);
      const total = (item?.steps || []).length;
      const hit = Object.values(done.steps[b.id]).filter(Boolean).length;
      let fired = "";
      if (total && hit === total && !done.complete[b.id]) {
        const r = await runOnDone(item);
        fired = r.text;
        if (r.ok) {
          done.undo[b.id] = r.journalId ? { journal: r.journalId } : {};
          done.complete[b.id] = fired;
          delete (done.failed ||= {})[b.id];
          console.log(`✓ ${item.company}: ${fired}`);
        } else {
          // Not a completion: leave the card open with the reason on it, and keep the tick so the
          // next change retries. Marking it done here is how a skipped lead stayed on the board.
          (done.failed ||= {})[b.id] = fired;
          console.log(`✗ ${item.company}: ${fired}`);
        }
      } else if (hit < total && done.complete[b.id]) {
        delete done.complete[b.id];   // unchecking reopens the card; the repo write is not undone (use Undo for that)
      }
      writeFileSync(STATE, JSON.stringify(done, null, 2));
      return json(res, { hit, total, complete: !!done.complete[b.id], fired, applied: appliedRows(), passed: passedRows() });
    }

    // Pass on a worked lead from its menu: the same repo write as the single-step pass card.
    if (req.url === "/api/pass") {
      const done = readJSON(STATE, { steps: {}, complete: {}, undo: {} });
      done.steps ||= {}; done.complete ||= {}; done.undo ||= {};
      const item = buildItems().find((i) => i.id === b.id);
      if (!item?.passOnDone) return json(res, { ok: false, text: "this card cannot be passed from here" });
      const pass = { ...item, onDone: item.passOnDone };
      const r = await runOnDone(pass);
      if (r.ok) { done.complete[b.id] = r.text; done.undo[b.id] = r.journalId ? { journal: r.journalId } : {}; }
      writeFileSync(STATE, JSON.stringify(done, null, 2));
      return json(res, { ok: r.ok, text: r.text, applied: appliedRows(), passed: passedRows() });
    }

    // Undo a finished card's repo write and reopen it. Available from "show N done" — the
    // reason this exists: a mis-click (ticking a step on a card that hadn't actually happened)
    // used to be permanent, silently, even though the UI already implied "recoverable."
    if (req.url === "/api/undo") {
      const done = readJSON(STATE, { steps: {}, complete: {}, undo: {} });
      done.steps ||= {}; done.complete ||= {}; done.undo ||= {};
      const snap = done.undo[b.id];
      const u = await undoOnDone(snap);
      // A refused undo (the files changed since) leaves the card finished and says why. Reopening it
      // while the repo still says "done" is how the two ended up disagreeing.
      if (!u.ok) { console.log(`✗ undo ${b.id}: ${u.text}`); return json(res, { ok: false, restored: u.text, applied: appliedRows(), passed: passedRows() }); }
      delete done.complete[b.id];
      done.steps[b.id] = {};
      delete done.undo[b.id];
      writeFileSync(STATE, JSON.stringify(done, null, 2));
      console.log(`↺ undo ${b.id}: ${u.text}`);
      return json(res, { ok: true, restored: u.text, applied: appliedRows(), passed: passedRows() });
    }

    // Pure UI state: seen (fade), minimized (collapse), dismissed (hide, recoverable). None of
    // these touch the repo — that's the whole point, they're for cutting board noise, not work.
    if (req.url === "/api/mark") {
      const field = ["seen", "minimized", "expanded", "dismissed"].includes(b.field) ? b.field : null;
      if (!field) return json(res, { ok: false });
      const done = readJSON(STATE, { steps: {}, complete: {} });
      done[field] ||= {};
      if (b.value) done[field][b.id] = true; else delete done[field][b.id];
      writeFileSync(STATE, JSON.stringify(done, null, 2));
      return json(res, { ok: true });
    }

    if (req.url === "/api/tag") {
      const done = readJSON(STATE, { steps: {}, complete: {}, tags: {} });
      done.tags ||= {};
      // First touch materializes the authored default (from actions.json) into state, so the
      // state list becomes the one source of truth for this card from here on.
      if (!done.tags[b.id]) {
        const item = buildItems().find((i) => i.id === b.id);
        done.tags[b.id] = [...(item?.tags || [])];
      }
      const tag = String(b.tag || "").trim().slice(0, 60);
      if (b.action === "add" && tag && !done.tags[b.id].includes(tag)) done.tags[b.id].push(tag);
      if (b.action === "remove") done.tags[b.id] = done.tags[b.id].filter((t) => t !== b.tag);
      writeFileSync(STATE, JSON.stringify(done, null, 2));
      return json(res, { tags: done.tags[b.id] });
    }

    // Work it. With a session live this really does start work: the press is on that session's
    // event stream within ~2s. With none live it degrades to the old behaviour rather than
    // failing, because "picked up next session" is still better than nothing.
    if (req.url === "/api/work") {
      const item = buildItems().find((i) => i.id === b.id);
      const sess = session();
      if (sess.live) {
        const d = dispatch({
          cmd: "work", args: b.company || "", cardId: b.id, slug: b.company || "",
          label: `Work it: ${b.company || b.id}`,
        });
        console.log(`→ dispatched to live session: ${b.company}`);
        return json(res, { dispatched: true, id: d.id, msg: `${b.company} sent to Claude — it is working on it now` });
      }
      const store = readJSON(INTENTS, { intents: [] });
      store.intents = (store.intents || []).filter((x) => x.id !== b.id);
      store.intents.push({
        id: b.id, company: b.company, kind: b.kind, queued: new Date().toISOString(),
        title: item?.title || "", note: item?.workNote || "", handled: false,
      });
      writeFileSync(INTENTS, JSON.stringify(store, null, 2));
      console.log(`→ queued for Claude: ${b.company}`);
      return json(res, { dispatched: false, msg: `${b.company} queued — no session is listening, so Claude picks it up next session` });
    }

    // Free text (or a slash command) into the live session, from the top bar or a card.
    if (req.url === "/api/ask") {
      const text = String(b.text || "").trim().slice(0, 2000);
      if (!text) return json(res, { ok: false, msg: "nothing to send" });
      const slash = text.startsWith("/");
      const d = dispatch({
        cmd: slash ? text.split(/\s+/)[0] : "ask",
        args: slash ? text.split(/\s+/).slice(1).join(" ") : (b.company ? `${b.company} :: ${text}` : text),
        cardId: b.id || "", slug: b.company || "", label: text.slice(0, 60), question: text,
      });
      if (!d.ok) return json(res, { ok: false, msg: d.reason });
      console.log(`→ ask: ${text.slice(0, 90)}`);
      return json(res, { ok: true, id: d.id, msg: "sent to Claude" });
    }

    if (req.url === "/api/open") {
      let msg;
      try { msg = openTarget(b.target, b.reveal); }
      catch (e) { msg = `could not open: ${e.message}`; }
      console.log(`  ${msg}`);
      return json(res, { msg });
    }
  }
  // Polled by the page every few seconds so the LIVE pill and any in-flight command status stay
  // truthful without a reload. Cheap: two small JSON reads.
  // Files the creative suggestion shows (one-pager preview, PDF): only png, pdf and similar, only inside
  // applications/{slug}/, never a path the browser typed in.
  if (req.url.startsWith("/asset/")) {
    const m = req.url.split("?")[0].match(/^\/asset\/([a-z0-9][a-z0-9-]*)\/([\w][\w.-]*)$/i);
    const types = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", mp4: "video/mp4", webm: "video/webm" };
    const ext = m && m[2].split(".").pop().toLowerCase(), f = m && join(ROOT, "applications", m[1], m[2]);
    if (!m || !types[ext] || !f.startsWith(join(ROOT, "applications")) || !existsSync(f)) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": types[ext], "cache-control": "no-cache" });
    return res.end(readFileSync(f));
  }
  // The analytics page and its data, rebuilt from the files on every load so it is never stale.
  if (req.url.split("?")[0] === "/api/analytics") return json(res, buildAnalytics());
  if (req.url.split("?")[0] === "/analytics") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(renderAnalytics());
  }
  // The Work now page: what needs hands today, across every tab. Read-only.
  if (req.url.split("?")[0] === "/api/worknow" || req.url.split("?")[0] === "/worknow") {
    const done = readJSON(STATE, { steps: {}, complete: {} });
    const open = buildItems().filter((i) => !done.complete?.[i.id] && !done.dismissed?.[i.id]);
    const data = buildWorkNow(open, loadReferrals(), TODAY());
    if (req.url.split("?")[0] === "/api/worknow") return json(res, data);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(renderWorkNow(data, TODAY()));
  }
  if (req.url === "/api/applied") return json(res, appliedRows());
  if (req.url === "/api/passed") return json(res, passedRows());
  if (req.url === "/api/live") {
    const sess = session();
    const cards = {};
    for (const c of loadCQueue().commands) {
      if (!c.cardId || c.cmd === "ask") continue;
      const prev = cards[c.cardId];
      if (!prev || new Date(c.queued) >= new Date(prev.queued)) {
        cards[c.cardId] = { status: c.status, result: c.result || "", queued: c.queued };
      }
    }
    return json(res, { live: sess.live, note: sess.note || "", reason: sess.reason || "", cards, threads: threadsFor() });
  }

  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(render());
});

server.on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  const url = `http://localhost:${PORT}`;
  console.log(`a board is already serving on ${url} — reusing it (it re-reads the queue on every load).`);
  if (!argv.includes("--no-open")) { try { execSync(`open "${url}"`); } catch {} }
  process.exit(0);
});

server.listen(PORT, "127.0.0.1", () => {
  const url = `http://localhost:${PORT}`;
  const items = buildItems();
  const done = readJSON(STATE, {});
  console.log(`action board on ${url} — ${items.filter((i) => !done.complete?.[i.id]).length} open of ${items.length}`);
  console.log("ctrl-c to stop");
  if (!argv.includes("--no-open")) { try { execSync(`open "${url}"`); } catch {} }
});
