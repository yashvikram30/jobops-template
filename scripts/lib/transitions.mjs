/**
 * transitions.mjs — the one place a job changes state.
 *
 * A job is recorded in three plain files (inbox/leads.md checkbox, applications/tracker.md row,
 * inbox/signals.md for signals) plus an optional GitHub issue. The old board changed them from
 * several places with fuzzy name matching, a shell-out, line-number snapshots for undo and no
 * lock, so a half-applied "move to passed / completed" was always one slow write away. This
 * module replaces every one of those paths:
 *
 *   • exact identity: a job is found by its canonical key (state.mjs `canon`), never by
 *     substring. Two candidates is an AMBIGUOUS error that lists them, never a guess.
 *   • a transition table: a job can only move along an allowed edge (drafted → sent, sent →
 *     followed-up, ...). Passing an application that already went out is refused.
 *   • all or nothing: every file edit is computed first, applied under one lock with temp file +
 *     rename, and rolled back if any step throws. The GitHub issue is a best-effort last step
 *     and can only ever produce a warning.
 *   • a journal: each move appends the exact before/after text of every line it changed to
 *     inbox/.transitions.jsonl, so `undo` restores by matching text, not by line number, and
 *     refuses (CONFLICT) rather than clobber a file that was edited in between.
 *   • idempotent: moving a job to the state it is already in is ok with `noop: true`.
 *
 * Synchronous on purpose: the files are small and this keeps the lock window tiny.
 * `root` is injectable so the tests run against a throwaway directory.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, rmSync, appendFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { ROOT as DEFAULT_ROOT, canon, parseStatus } from "./state.mjs";
import { today } from "./today.mjs";

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------
/** Which tracker statuses a job may move to from each status. `none` = no tracker row yet. */
export const EDGES = {
  none:                  ["drafted", "hold", "sent"],
  drafted:               ["hold", "sent", "skipped", "awaiting-connection"],
  hold:                  ["drafted", "sent", "skipped"],
  "awaiting-connection": ["sent", "skipped", "ghosted", "closed"],
  sent:                  ["followed-up", "replied", "screening", "interview", "rejected", "ghosted", "closed"],
  "followed-up":         ["replied", "screening", "interview", "rejected", "ghosted", "closed"],
  replied:               ["screening", "interview", "offer", "rejected", "closed"],
  screening:             ["interview", "offer", "rejected", "closed"],
  interview:             ["offer", "rejected", "closed"],
  offer:                 ["closed", "rejected"],
  ghosted:               ["replied", "closed"],        // a late reply is real; nothing else comes back
  rejected:              [],
  closed:                [],
  skipped:               [],
  "needs-review":        ["drafted", "hold", "sent", "followed-up", "replied", "screening", "interview", "rejected", "ghosted", "closed"],
};
const TRACKER_TARGETS = new Set(Object.values(EDGES).flat());
/** Lead decisions. `passed` writes [x], `applied` writes [d]. */
/** `drafted` is "Work it": the lead is decided (worked, [d]) and a drafted tracker row holds it until it is sent or passed. */
const LEAD_TARGETS = { passed: "x", applied: "d", drafted: "d" };
const LEAD_RE = /^(\s*- \[)(.)(\] \*\*(.+?)\*\*)(.*)$/;
const STAMP_RE = /\s*\|\s*[✓✗→] (?:processed|skipped|promoted) \d{4}-\d{2}-\d{2}\s*$/;

const fail = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });
/**
 * Short hash that identifies a lead or tracker line. The checkbox, the "✓ processed / ✗ skipped"
 * stamp and the tracker's status and follow-up cells are blanked first, so the hash is the same
 * before and after this module moves the line. A second press from a stale card therefore finds
 * its line, sees it already moved, and is a no-op instead of an error. Any other edit to the
 * line changes the hash, which is the point: a hash that no longer matches means the file moved on.
 */
export function lineHash(text) {
  let t = String(text ?? "");
  const m = t.match(LEAD_RE);
  if (m) t = `${m[1]} ${m[3]}${m[5].replace(STAMP_RE, "")}`;
  else if (t.split("|").length >= 11) { const c = t.split("|"); c[8] = ""; c[9] = ""; t = c.join("|"); }
  return createHash("sha1").update(t).digest("hex").slice(0, 12);
}
const sha = lineHash;
const _unusedSha = (s) => createHash("sha1").update(s).digest("hex").slice(0, 12);
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const cleanCell = (t) => String(t ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------
// Lock and atomic write
// ---------------------------------------------------------------------------
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** One writer at a time across the board, the CLI and any script. A lock older than 30s is stale. */
export function withLock(root, fn, { waitMs = 5000 } = {}) {
  const base = join(root, ".cache");
  const dir = join(base, "jobops.lock");
  mkdirSync(base, { recursive: true });
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      mkdirSync(dir);
      writeFileSync(join(dir, "owner"), `${process.pid} ${Date.now()}`);
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let age = 0;
      try { age = Date.now() - Number(readFileSync(join(dir, "owner"), "utf8").split(" ")[1]); }
      catch { try { age = Date.now() - statSync(dir).mtimeMs; } catch { age = 0; } }
      if (age > 30_000) { rmSync(dir, { recursive: true, force: true }); continue; }
      if (Date.now() > deadline) return fail("LOCKED", "another write is in progress (the lock is held); try again in a moment");
      sleep(40);
    }
  }
  try { return fn(); } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** temp file in the same directory + rename, so a reader never sees half a file. */
export function atomicWrite(path, text) {
  const tmp = `${path}.tmp-${process.pid}-${randomUUID().slice(0, 6)}`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

// ---------------------------------------------------------------------------
// Parsing (same shapes as state.mjs, with the raw line kept so edits are text-exact)
// ---------------------------------------------------------------------------
const readText = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "");

function parseLeadLines(lines) {
  const out = [];
  lines.forEach((text, index) => {
    const m = text.match(LEAD_RE);
    if (!m) return;
    out.push({ index, text, name: m[4], key: canon(m[4]), box: (m[2] || " ").toLowerCase(), m });
  });
  return out;
}
function parseTrackerLines(lines) {
  const out = [];
  lines.forEach((text, index) => {
    const c = text.split("|").map((s) => s.trim());
    if (c.length < 11 || c[1] === "date" || c[1].startsWith("---")) return;
    const { status } = parseStatus(c[8]);
    out.push({ index, text, company: c[2], key: canon(c[2]), role: c[3], channel: c[5], status: status || "needs-review" });
  });
  return out;
}
const folderKnown = (root, name) => {
  const k = canon(name);
  try { return !!k && readdirSync(join(root, "applications")).some((d) => canon(d) === k); } catch { return false; }
};

// ---------------------------------------------------------------------------
// Choosing exactly one row
// ---------------------------------------------------------------------------
/**
 * `rows` all share the job's canonical key. Pick one: by an explicit text hash if given, else the
 * only row, else the only row that can legally take this move. Anything else is AMBIGUOUS and says which.
 */
function pickOne(rows, { hash, usable, what }) {
  if (hash) {
    const hit = rows.filter((r) => sha(r.text) === hash);
    if (hit.length === 1) return { row: hit[0] };
    return { error: fail("NOT_FOUND", `no ${what} matches hash ${hash}; the file changed since the board loaded it`) };
  }
  if (rows.length <= 1) return { row: rows[0] || null };
  const ok = usable ? rows.filter(usable) : rows;
  if (ok.length === 1) return { row: ok[0] };
  return {
    error: fail("AMBIGUOUS", `${rows.length} ${what}s match this company and ${ok.length === 0 ? "none" : "more than one"} can take this move; pass its hash`,
      { candidates: rows.map((r) => ({ hash: sha(r.text), line: r.index + 1, text: r.text.slice(0, 140) })) }),
  };
}

// ---------------------------------------------------------------------------
// Planning (pure: reads files, returns the edits, writes nothing)
// ---------------------------------------------------------------------------
/**
 * @typedef {object} MoveInput
 * @property {string} company        display name or slug; matched on its canonical key
 * @property {string} to             "passed" | "applied" | a tracker status (followed-up, ghosted, replied, ...)
 * @property {"leads"|"signals"} [source]   which checkbox file the lead lives in (default leads)
 * @property {string} [followUp]     "+7d" | "none" | YYYY-MM-DD (default: +7d when sending, none otherwise)
 * @property {string} [leadHash]     text hash of the exact lead line, when a company has several
 * @property {string} [trackerHash]  text hash of the exact tracker row
 * @property {object} [info]         {role, grade, channel, slug, notes} used only when a tracker row has to be created
 * @property {string} [reason]       GitHub close comment
 * @property {boolean} [force]       skip the transition table (never used by the board)
 * @property {boolean} [noGithub]
 * @property {object} [meta]       stored on the journal entry
 * @property {"both"|"lead"|"tracker"} [scope]  which store(s) a lead decision touches (default both)
 */

function plan(root, input) {
  const { company, to } = input;
  const source = input.source === "signals" ? "signals" : "leads";
  const key = canon(company);
  if (!key) return fail("NOT_FOUND", "no company name given");
  const day = input.today || today();

  const leadsPath = join(root, "inbox", source === "signals" ? "signals.md" : "leads.md");
  const trackerPath = join(root, "applications", "tracker.md");
  const leadLines = readText(leadsPath).split("\n");
  const trackerLines = readText(trackerPath).split("\n");
  const leadRows = parseLeadLines(leadLines).filter((r) => r.key === key);
  const trackerRows = parseTrackerLines(trackerLines).filter((r) => r.key === key);

  const scope = input.scope || "both";
  const decidesLead = to in LEAD_TARGETS && source === "leads" && scope !== "tracker";
  const signalMove = source === "signals" && (to === "passed" || to === "promoted");
  const isTrackerTarget = TRACKER_TARGETS.has(to) || to === "applied";
  if (!decidesLead && !signalMove && !isTrackerTarget) return fail("INVALID_TRANSITION", `unknown target "${to}"`);

  // Known nowhere: a typo must fail, not create a phantom.
  if (!leadRows.length && !trackerRows.length && !folderKnown(root, company)) {
    return fail("NOT_FOUND", `"${company}" is not in ${source}.md, the tracker or applications/`);
  }

  const edits = [];   // {file, kind, index, before, after}
  const notes = [];
  let noop = false;

  // ---- the lead checkbox ----
  let lead = null;
  const draftRows = trackerRows.filter((r) => ["drafted", "hold", "needs-review"].includes(r.status));
  if (decidesLead || signalMove) {
    const want = to === "passed" ? "x" : to === "promoted" ? ">" : "d";
    const undecided = (r) => r.box === " " || r.box === ">";
    // A worked lead ([d]) with a draft behind it can still be passed or sent; one with no draft already went out.
    const usable = to === "passed" ? (r) => undecided(r) || (r.box === "d" && draftRows.length > 0) : to === "applied" || to === "drafted" ? (r) => undecided(r) || r.box === "d" : undecided;
    const picked = pickOne(leadRows, { hash: input.leadHash, usable, what: "lead line" });
    if (picked.error) return picked.error;
    lead = picked.row;
    if (!lead) {
      if (source === "signals") return fail("NOT_FOUND", `no entry in signals.md for "${company}"`);
      notes.push(`no leads.md entry for ${company} (tracked elsewhere, nothing to mark)`);
    } else if (lead.box === want) {
      noop = true;
      notes.push(`already [${want}] in ${source}.md`);
    } else if (!input.force && lead.box === "d" && want === "x" && draftRows.length === 0) {
      return fail("INVALID_TRANSITION", `${lead.name} is already applied ([d]); it lives under Applied and cannot be passed. Use undo first.`);
    } else if (!input.force && lead.box === "x" && want === "d") {
      return fail("INVALID_TRANSITION", `${lead.name} was passed ([x]). Undo the pass first, then apply.`);
    } else {
      const stamp = want === "x" ? "✗ skipped" : want === ">" ? "→ promoted" : "✓ processed";
      const tail = lead.m[5].replace(STAMP_RE, "");
      const after = `${lead.m[1]}${want}${lead.m[3]}${tail} | ${stamp} ${day}`;
      edits.push({ file: source === "signals" ? "inbox/signals.md" : "inbox/leads.md", kind: "replace", index: lead.index, before: lead.text, after, key: "lead" });
    }
  }

  // ---- the tracker row ----
  if (source === "leads" && scope !== "lead") {
    if (to === "passed") {
      // Passing a lead only ever closes a draft. A company can hold several postings under one key
      // (Google, Amazon), so a row that already went out may belong to a different posting: it is
      // left untouched and named in a warning, never blocked on and never edited.
      const drafts = trackerRows.filter((r) => ["drafted", "hold", "needs-review"].includes(r.status));
      const gone = trackerRows.filter((r) => !["drafted", "hold", "needs-review", "skipped"].includes(r.status));
      let draft = null;
      if (input.trackerHash) {
        const hit = trackerRows.filter((r) => sha(r.text) === input.trackerHash);
        if (hit.length !== 1) return fail("NOT_FOUND", `no tracker row matches hash ${input.trackerHash}; the file changed since the board loaded it`);
        draft = hit[0];
        if (!["drafted", "hold", "needs-review"].includes(draft.status)) {
          return fail("INVALID_TRANSITION", `${draft.company} is "${draft.status}" in the tracker: it went out, so it cannot be passed`);
        }
      } else if (drafts.length === 1) draft = drafts[0];
      else if (drafts.length > 1) {
        return fail("AMBIGUOUS", `${drafts.length} drafted tracker rows match this company; pass the hash of the one to close`,
          { candidates: drafts.map((r) => ({ hash: sha(r.text), line: r.index + 1, text: r.text.slice(0, 140) })) });
      }
      if (draft) edits.push(trackerEdit(draft, { status: "skipped", followUp: "none", day, input }));
      if (!input.trackerHash) for (const r of gone) notes.push(`left the "${r.status}" tracker row for ${r.company} (${r.role || "another posting"}) untouched`);
    } else if (decidesLead || isTrackerTarget) {
      const target = to === "applied" ? "sent" : to;
      const legal = (r) => (EDGES[r.status] || []).includes(target);
      let row = null;
      if (input.trackerHash) {
        const hit = trackerRows.filter((r) => sha(r.text) === input.trackerHash);
        if (hit.length !== 1) return fail("NOT_FOUND", `no tracker row matches hash ${input.trackerHash}; the file changed since the board loaded it`);
        row = hit[0];
      } else {
        // A company can hold several postings under one key. Prefer the one row that can legally make this move;
        // a row already in the target state is only used when no row can move (that is a no-op).
        const movable = trackerRows.filter(legal);
        const same = trackerRows.filter((r) => r.status === target);
        if (movable.length === 1) row = movable[0];
        else if (movable.length > 1) {
          return fail("AMBIGUOUS", `${movable.length} tracker rows match this company and can take this move; pass the hash of the one you mean`,
            { candidates: movable.map((r) => ({ hash: sha(r.text), line: r.index + 1, text: r.text.slice(0, 140) })) });
        } else if (same.length === 1) row = same[0];
        else if (same.length > 1) {
          return fail("AMBIGUOUS", `${same.length} tracker rows already say "${target}"; pass the hash of the one you mean`,
            { candidates: same.map((r) => ({ hash: sha(r.text), line: r.index + 1, text: r.text.slice(0, 140) })) });
        } else if (trackerRows.length === 1 && target !== "drafted") row = trackerRows[0];   // reported below as an illegal move
        else if (trackerRows.length > 1 && target !== "drafted") {
          return fail("AMBIGUOUS", `${trackerRows.length} tracker rows match this company and none can move to "${target}"; pass the hash of the one you mean`,
            { candidates: trackerRows.map((r) => ({ hash: sha(r.text), line: r.index + 1, text: r.text.slice(0, 140) })) });
        }
        // target "drafted" with no row able to take it: this is a new posting at a company that already has other
        // rows (sent, rejected), so a new drafted row is created and the others are left alone.
      }
      const from = row ? row.status : "none";
      if (!row) {
        if (target === "sent" || target === "drafted" || target === "hold") {
          const created = newTrackerRow(trackerLines, company, target, input, day);
          if (created.error) return created.error;
          edits.push(created.edit);
          const others = trackerRows.filter((r) => r.status !== "drafted");
          if (target === "drafted" && others.length) notes.push(`left ${others.length === 1 ? "the other tracker row" : `${others.length} other tracker rows`} for this company untouched`);
        } else {
          return fail("INVALID_TRANSITION", `no tracker row for ${company}; it cannot move to "${target}"`);
        }
      } else if (from === target) {
        // Same status, but the caller passed a follow-up: change only that cell (the user, 2026-11-21: "if no email was
        // sent, remove it from follow-up"). The status and its date stay as they were.
        const fuIn = input.followUp;
        const fuNow = row.text.split("|")[9]?.trim();
        if (fuIn !== undefined && fuIn !== "+7d" && fuIn !== fuNow) {
          const cells = row.text.split("|");
          cells[9] = ` ${fuIn} `;
          edits.push({ file: "applications/tracker.md", kind: "replace", index: row.index, before: row.text, after: cells.join("|"), key: "tracker" });
          notes.push(`follow-up changed to "${fuIn}"; status unchanged`);
        } else notes.push(`tracker already "${target}"`);
      } else if (!input.force && !(EDGES[from] || []).includes(target)) {
        return fail("INVALID_TRANSITION", `${row.company}: "${from}" cannot move to "${target}" (allowed: ${(EDGES[from] || []).join(", ") || "none"})`);
      } else {
        edits.push(trackerEdit(row, { status: target, followUp: input.followUp ?? (target === "sent" || target === "followed-up" ? "+7d" : "none"), day, input }));
      }
    }
  }

  if (!edits.length && !noop) noop = true;
  return { ok: true, edits, notes, noop, lead: lead ? { name: lead.name, text: lead.text } : null, day };
}

/** plan() reads files, so a bad path or a directory where a file should be is an IO result, never a throw. */
function safePlan(root, input) {
  try { return plan(root, input); }
  catch (err) { return fail("IO", `could not read the files: ${err.message}`); }
}

function trackerEdit(row, { status, followUp, day }) {
  const cells = row.text.split("|");
  cells[8] = ` ${status} ${day} `;
  const fu = followUp === "+7d" ? addDays(day, 7) : followUp || "none";
  cells[9] = ` ${fu} `;
  return { file: "applications/tracker.md", kind: "replace", index: row.index, before: row.text, after: cells.join("|"), key: "tracker" };
}

function newTrackerRow(lines, company, status, input, day) {
  let last = -1;
  lines.forEach((l, n) => { if (l.startsWith("| ") && l.split("|").length >= 11) last = n; });
  if (last < 0) return { error: fail("IO", "the tracker has no table to append to") };
  const info = input.info || {};
  const slug = cleanCell(info.slug);
  const fu = input.followUp === "+7d" || (!input.followUp && status === "sent") ? addDays(day, 7) : input.followUp || "none";
  const channel = cleanCell(info.channel) || (slug ? `see applications/${slug}/outreach.md` : "see the board card");
  const note = info.notes || (status === "drafted"
    ? `**Worked from the board on ${day} (Work it); Claude is preparing the folder.** Not sent. Role and grade come from the lead, so check them against the folder.`
    : `**Row created by the board on ${day} when the card was moved to ${status}; the real send time is unconfirmed.** Role, channel and framing come from the card, so check them against the folder.`);
  const after = `| ${day} | ${cleanCell(company)} | ${cleanCell(info.role).slice(0, 140) || "role not recorded"} | ${cleanCell(info.grade) || "?"} | ${channel} | see ${slug ? `applications/${slug}/log.md` : "the card"} | n/a | ${status} ${day} | ${fu} | ${cleanCell(note)} |`;
  return { edit: { file: "applications/tracker.md", kind: "insert", index: last + 1, before: null, after, key: "tracker" } };
}

// ---------------------------------------------------------------------------
// Applying
// ---------------------------------------------------------------------------
/** Apply edits to in-memory line arrays, highest index first so inserts do not shift replaces. */
function applyToLines(lines, edits) {
  const out = lines.slice();
  // Highest index first so earlier edits do not shift later ones. Several inserts at one index are applied last
  // given first, so they land in the order they were given.
  const ordered = edits.map((e, seq) => ({ e, seq })).sort((a, b) => (b.e.index - a.e.index) || (b.seq - a.seq)).map((x) => x.e);
  for (const e of ordered) {
    if (e.kind === "replace") {
      if (out[e.index] !== e.before) throw new Error(`conflict: line ${e.index + 1} changed while planning`);
      out[e.index] = e.after;
    } else if (e.kind === "insert") out.splice(e.index, 0, e.after);
    else if (e.kind === "delete") {
      if (out[e.index] !== e.before) throw new Error(`conflict: line ${e.index + 1} changed while planning`);
      out.splice(e.index, 1);
    }
  }
  return out;
}

/** Write every touched file or none of them. */
export function commitEdits(root, edits) {
  const byFile = new Map();
  for (const e of edits) (byFile.get(e.file) || byFile.set(e.file, []).get(e.file)).push(e);
  const originals = new Map();
  const written = [];
  try {
    for (const [file, es] of byFile) {
      const abs = join(root, file);
      const text = readText(abs);
      originals.set(file, text);
      const next = applyToLines(text.split("\n"), es).join("\n");
      atomicWrite(abs, next);
      written.push(file);
    }
  } catch (err) {
    for (const file of written) { try { atomicWrite(join(root, file), originals.get(file)); } catch { /* best effort */ } }
    throw err;
  }
}

const journalPath = (root) => join(root, "inbox", ".transitions.jsonl");
export function readJournal(root = DEFAULT_ROOT) {
  return readText(journalPath(root)).split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/** Close or comment on the GitHub issue the scout opened. Never throws: a failure is a warning. */
function githubStep(root, leadText, to, reason, day) {
  if (!leadText) return null;
  const issuedFile = join(root, "inbox", ".issued.json");
  let issued = {};
  try { issued = JSON.parse(readText(issuedFile) || "{}"); } catch { /* none */ }
  const hnId = (leadText.match(/item\?id=(\d+)/) || [])[1];
  const url = (leadText.match(/https?:\/\/\S+/) || [])[0];
  const no = hnId ? issued[hnId] : url ? issued[`sig:${url}`] : undefined;
  if (!no) return null;
  try {
    const state = execFileSync("gh", ["issue", "view", String(no), "--json", "state", "-q", ".state"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    if (to === "promoted") return { issue: no, action: "none", note: "promotion leaves the issue open" };
    if (state === "CLOSED") return { issue: no, action: "none", note: "already closed" };
    const why = to === "passed" ? "not planned" : "completed";
    execFileSync("gh", ["issue", "close", String(no), "--reason", why, "--comment", `${to === "passed" ? "Skipped" : "Processed"} via JobOps (${day}): ${reason || (to === "passed" ? "decided not to apply" : "applied")}.`], { cwd: root, stdio: "pipe" });
    return { issue: no, action: "closed", reason: why };
  } catch (e) {
    return { issue: no, action: "failed", warning: `could not update issue #${no} (${String(e.message || "").split("\n")[0]}); close it by hand with gh` };
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
/** What would change, with no write. The board shows this before a risky move. */
export function previewMove(input, { root = DEFAULT_ROOT } = {}) {
  const p = safePlan(root, input);
  if (!p.ok) return p;
  return { ok: true, noop: p.noop, notes: p.notes, changes: p.edits.map(({ file, kind, before, after }) => ({ file, kind, before, after })) };
}

/** Move one job. Returns {ok, id, noop, summary, changes, warnings} or {ok:false, code, message}. */
export function moveJob(input, { root = DEFAULT_ROOT } = {}) {
  return withLock(root, () => {
    const p = safePlan(root, input);
    if (!p.ok) return p;
    const summary = [...p.notes];
    if (p.noop && !p.edits.length) return { ok: true, noop: true, id: null, summary: summary.join(" · ") || "nothing to change", changes: [], warnings: [] };

    try { commitEdits(root, p.edits); }
    catch (err) { return fail("IO", `nothing was written: ${err.message}`); }

    const id = randomUUID().slice(0, 8);
    const entry = {
      id, at: new Date().toISOString(), day: p.day, company: input.company, to: input.to, source: input.source || "leads",
      changes: p.edits.map(({ file, kind, before, after }) => ({ file, kind, before, after })),
      github: null, undone: false, ...(input.meta ? { meta: input.meta } : {}),
    };
    const warnings = [];
    if (!input.noGithub && p.lead && (input.to === "passed" || input.to === "applied" || input.to === "drafted" || input.to === "promoted")) {
      entry.github = githubStep(root, p.lead.text, input.to, input.reason, p.day);
      if (entry.github?.warning) warnings.push(entry.github.warning);
    }
    try { mkdirSync(join(root, "inbox"), { recursive: true }); appendFileSync(journalPath(root), JSON.stringify(entry) + "\n"); }
    catch (err) { warnings.push(`the move was written but the journal was not (${err.message}); undo will not know about it`); }

    for (const e of p.edits) summary.push(e.file.endsWith("tracker.md") ? `tracker: ${input.company} → ${e.after.split("|")[8]?.trim().split(" ")[0] || input.to}${e.kind === "insert" ? " (row created)" : ""}` : `${e.file.split("/").pop()}: ${input.company} → [${e.after.match(/^\s*- \[(.)\]/)?.[1]}]`);
    return { ok: true, noop: false, id, summary: summary.join(" · "), changes: entry.changes, warnings, github: entry.github };
  });
}

/**
 * Reverse a journal entry by matching text. Refuses the whole undo (CONFLICT) if any line is not
 * exactly as the move left it, because a partial undo is worse than none.
 */
export function undoMove(id, { root = DEFAULT_ROOT } = {}) {
  return withLock(root, () => {
    const journal = readJournal(root);
    const entry = journal.find((e) => e.id === id);
    if (!entry) return fail("NOT_FOUND", `no journal entry ${id}`);
    if (entry.undone) return { ok: true, noop: true, summary: "already undone", warnings: [] };

    const byFile = new Map();
    for (const c of entry.changes) (byFile.get(c.file) || byFile.set(c.file, []).get(c.file)).push(c);
    const next = new Map();
    for (const [file, changes] of byFile) {
      let lines = readText(join(root, file)).split("\n");
      for (const c of changes) {
        const at = lines.map((l, i) => (l === c.after ? i : -1)).filter((i) => i >= 0);
        if (at.length !== 1) return fail("CONFLICT", `cannot undo: ${file} no longer has exactly one line matching what the move wrote (found ${at.length}). Fix it by hand.`, { file, expected: c.after });
        if (c.kind === "insert") lines.splice(at[0], 1);
        else lines[at[0]] = c.before;
      }
      next.set(file, lines.join("\n"));
    }
    const originals = new Map();
    const written = [];
    try {
      for (const [file, text] of next) { originals.set(file, readText(join(root, file))); atomicWrite(join(root, file), text); written.push(file); }
    } catch (err) {
      for (const f of written) { try { atomicWrite(join(root, f), originals.get(f)); } catch { /* best effort */ } }
      return fail("IO", `nothing was undone: ${err.message}`);
    }

    const warnings = [];
    if (entry.github?.action === "closed" && entry.github.issue) {
      try { execFileSync("gh", ["issue", "reopen", String(entry.github.issue), "--comment", "Reopened via JobOps undo: the earlier close was a mis-click."], { cwd: root, stdio: "pipe" }); }
      catch (e) { warnings.push(`could not reopen issue #${entry.github.issue}; reopen it by hand (${String(e.message || "").split("\n")[0]})`); }
    }
    // Mark undone by rewriting the journal atomically (append-only except for this one flag).
    const all = journal.map((e) => (e.id === id ? { ...e, undone: true, undoneAt: new Date().toISOString() } : e));
    atomicWrite(journalPath(root), all.map((e) => JSON.stringify(e)).join("\n") + "\n");
    return { ok: true, noop: false, summary: `undid ${entry.to} for ${entry.company}`, warnings };
  });
}

/** The most recent journal entry for a company that has not been undone, for an Undo button. */
export function lastMoveFor(company, { root = DEFAULT_ROOT } = {}) {
  const k = canon(company);
  return readJournal(root).filter((e) => !e.undone && canon(e.company) === k).pop() || null;
}

/** Attach a note to a journal entry after the fact (the work request a move queued, for example). */
export function annotateJournal(id, patch, { root = DEFAULT_ROOT } = {}) {
  return withLock(root, () => {
    const journal = readJournal(root);
    if (!journal.some((e) => e.id === id)) return fail("NOT_FOUND", `no journal entry ${id}`);
    atomicWrite(journalPath(root), journal.map((e) => JSON.stringify(e.id === id ? { ...e, meta: { ...(e.meta || {}), ...patch } } : e)).join("\n") + "\n");
    return { ok: true };
  });
}

export const getEntry = (id, { root = DEFAULT_ROOT } = {}) => readJournal(root).find((e) => e.id === id) || null;

// ---------------------------------------------------------------------------
// Adding new leads
// ---------------------------------------------------------------------------
const norm = (t) => String(t || "").toLowerCase().replace(/\s+/g, " ").trim();
const urlKey = (u) => { try { const x = new URL(u); return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}`.toLowerCase(); } catch { return ""; } };
const oneLine = (t) => String(t ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
const isDate = (d) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d))) return false; const t = Date.parse(`${d}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; };

/**
 * Add new, undecided leads to inbox/leads.md, in the same one-line shape the scouts write:
 *   - [ ] **Name** — role | G | posted DATE | found DATE | URL | why: ... | founder/HM: ...
 * Each lead is refused (named in `skipped`, never silently dropped) when its URL or its exact name is already in the file,
 * or when a field is missing or malformed. Lines are inserted after the last lead line, whether or not the file ends in a
 * newline, in the order given, and the whole batch is one journal entry, so Undo removes exactly these lines.
 *
 * @param {{name: string, role: string, grade: string, url: string, why: string, posted?: string, found?: string, closes?: string, contact?: string}[]} leads
 */
export function addLeads(leads, { root = DEFAULT_ROOT, today: day = today() } = {}) {
  if (!Array.isArray(leads) || !leads.length) return fail("BAD_REQUEST", "no leads to add");
  return withLock(root, () => {
    const file = join(root, "inbox", "leads.md");
    let lines;
    try { lines = readText(file).split("\n"); } catch (err) { return fail("IO", `could not read leads.md: ${err.message}`); }
    const existing = parseLeadLines(lines);
    const seenUrl = new Set(existing.flatMap((r) => [...r.text.matchAll(/https?:\/\/[^\s|)]+/g)].map((m) => urlKey(m[0]))).values());
    const seenName = new Set(existing.map((r) => norm(r.name)));
    const added = [], skipped = [], out = [];
    for (const l of leads) {
      const name = oneLine(l?.name), role = oneLine(l?.role), why = oneLine(l?.why), url = String(l?.url || "").trim();
      const grade = String(l?.grade || "").toUpperCase();
      const posted = l?.posted || null, found = l?.found || day, closes = l?.closes || null;
      const bad = !name ? "no name" : !role ? "no role" : !why ? "no reason (why)" : !/^[A-F]$/.test(grade) ? "grade must be A to F"
        : !/^https?:\/\/\S+$/.test(url) ? "a lead needs one apply link" : [posted, found, closes].some((d) => d && !isDate(d)) ? "a date is not YYYY-MM-DD" : null;
      if (bad) { skipped.push({ name: name || "(unnamed)", reason: bad }); continue; }
      const uk = urlKey(url);
      if (seenUrl.has(uk)) { skipped.push({ name, reason: "this link is already in leads.md" }); continue; }
      if (seenName.has(norm(name))) { skipped.push({ name, reason: "a lead with exactly this name is already in leads.md" }); continue; }
      seenUrl.add(uk); seenName.add(norm(name));
      const line = `- [ ] **${name}** — ${role} | ${grade} | ${posted ? `posted ${posted}` : "posted date not stated"} | found ${found}${closes ? ` | closes ${closes}` : ""} | ${url} | why: ${why} | founder/HM: ${oneLine(l?.contact) || "not published"}`;
      out.push(line); added.push(name);
    }
    if (!out.length) return { ok: true, noop: true, added, skipped, id: null, summary: "nothing new to add" };

    const lastLead = existing.length ? existing[existing.length - 1].index : -1;
    let at = lastLead + 1;
    if (lastLead === -1) { at = lines.length; while (at > 0 && lines[at - 1] === "") at--; }
    const edits = out.map((after) => ({ file: "inbox/leads.md", kind: "insert", index: at, before: null, after, key: "lead" }));
    try { commitEdits(root, edits); } catch (err) { return fail("IO", `nothing was written: ${err.message}`); }

    const id = randomUUID().slice(0, 8);
    const entry = { id, at: new Date().toISOString(), day, company: added.join(", "), to: "added", source: "leads", changes: edits.map(({ file: f, kind, before, after }) => ({ file: f, kind, before, after })), github: null, undone: false };
    const warnings = [];
    try { mkdirSync(join(root, "inbox"), { recursive: true }); appendFileSync(journalPath(root), JSON.stringify(entry) + "\n"); }
    catch (err) { warnings.push(`the leads were written but the journal was not (${err.message}); undo will not know about them`); }
    return { ok: true, noop: false, id, added, skipped, warnings, summary: `added ${added.length} lead${added.length === 1 ? "" : "s"} to leads.md` };
  });
}
