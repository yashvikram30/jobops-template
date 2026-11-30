/**
 * ideas.mjs: the idea tracker and planner (the user, 2026-11-07). Notes about the job search that are not a job:
 * "ask the your employer lead about a return offer", "write a post about the refresh v2 redesign", "check your college
 * placement dates". One file, inbox/ideas.json, written only through this module (atomic, under the same lock
 * as every other board writer).
 *
 *   status:  idea -> planned -> doing -> done, plus dropped (hidden, restorable)
 *   fields:  title (required), notes (plain text), tags, due (YYYY-MM-DD), company (free text, optional link to a job)
 *
 * Not a source of truth for any job. Losing this file loses only these notes.
 */
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWrite, withLock } from "./transitions.mjs";

export const STATUSES = ["idea", "planned", "doing", "done", "dropped"];
export const LIMITS = { title: 140, notes: 8000, tag: 30, tags: 8, company: 120, ideas: 2000 };
const FILE = "inbox/ideas.json";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (code, message) => ({ ok: false, code, message });

const read = (root) => {
  try {
    const s = JSON.parse(readFileSync(join(root, FILE), "utf8"));
    return { ideas: Array.isArray(s.ideas) ? s.ideas.filter((i) => i && typeof i.id === "string" && typeof i.title === "string") : [] };
  } catch { return { ideas: [] }; }
};
const write = (root, data) => { mkdirSync(join(root, "inbox"), { recursive: true }); atomicWrite(join(root, FILE), JSON.stringify(data, null, 2) + "\n"); };

const validDate = (d) => DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const cleanTags = (tags) => {
  const out = [];
  for (const t of Array.isArray(tags) ? tags : String(tags ?? "").split(",")) {
    const v = String(t).trim().toLowerCase().replace(/\s+/g, "-").replace(/^#/, "");
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
};

/** Validate the fields present in `f`. Returns {error} or {value} holding only the cleaned fields. */
function check(f, { requireTitle }) {
  const v = {};
  if (f.title !== undefined || requireTitle) {
    const t = String(f.title ?? "").replace(/\s+/g, " ").trim();
    if (!t) return { error: fail("BAD_REQUEST", "an idea needs a title") };
    if (t.length > LIMITS.title) return { error: fail("BAD_REQUEST", `the title is ${t.length} characters; the limit is ${LIMITS.title}`) };
    v.title = t;
  }
  if (f.notes !== undefined) {
    const n = String(f.notes).replace(/\r\n/g, "\n");
    if (n.length > LIMITS.notes) return { error: fail("BAD_REQUEST", `the notes are ${n.length} characters; the limit is ${LIMITS.notes}`) };
    v.notes = n.replace(/\s+$/, "");
  }
  if (f.status !== undefined) {
    if (!STATUSES.includes(f.status)) return { error: fail("BAD_REQUEST", `status must be one of ${STATUSES.join(", ")}`) };
    v.status = f.status;
  }
  if (f.due !== undefined) {
    if (f.due === null || f.due === "") v.due = null;
    else if (!validDate(String(f.due))) return { error: fail("BAD_REQUEST", "the due date must be a real date as YYYY-MM-DD") };
    else v.due = String(f.due);
  }
  if (f.tags !== undefined) {
    const tags = cleanTags(f.tags);
    if (tags.length > LIMITS.tags) return { error: fail("BAD_REQUEST", `at most ${LIMITS.tags} tags`) };
    if (tags.some((t) => t.length > LIMITS.tag)) return { error: fail("BAD_REQUEST", `a tag is longer than ${LIMITS.tag} characters`) };
    v.tags = tags;
  }
  if (f.company !== undefined) {
    const c = String(f.company ?? "").replace(/\s+/g, " ").trim();
    if (c.length > LIMITS.company) return { error: fail("BAD_REQUEST", `the company is longer than ${LIMITS.company} characters`) };
    v.company = c;
  }
  return { value: v };
}

/** Ideas in display order: doing, planned, idea, done, dropped; inside a status, due soonest first (undated last), then newest. */
const ORDER = { doing: 0, planned: 1, idea: 2, done: 3, dropped: 4 };
export const sortIdeas = (a, b) =>
  (ORDER[a.status] - ORDER[b.status]) ||
  ((a.due && b.due) ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0) ||
  String(b.updated).localeCompare(String(a.updated));

/**
 * The quick-add line: "ask the your employer lead about a return offer #sms #career by 2026-12-01".
 * Words starting with # become tags, and a trailing "by YYYY-MM-DD" or "due YYYY-MM-DD" becomes the due date.
 * Everything else is the title, in order. Pure, so the page sends the raw line and this decides.
 */
export function parseQuickAdd(text) {
  let t = String(text ?? "").replace(/\s+/g, " ").trim();
  let due;
  const m = t.match(/\s(?:by|due)\s+(\d{4}-\d{2}-\d{2})$/i);
  if (m) { due = m[1]; t = t.slice(0, m.index).trim(); }
  const tags = [];
  const title = t.split(" ").filter((w) => { const g = /^#([\w-]+)$/.exec(w); if (g) { tags.push(g[1]); return false; } return true; }).join(" ");
  return { title, tags, ...(due ? { due } : {}) };
}

export const addQuickIdea = (root, text, now) => addIdea(root, parseQuickAdd(text), now);

export function listIdeas(root, { includeDropped = false } = {}) {
  return read(root).ideas.filter((i) => includeDropped || i.status !== "dropped").sort(sortIdeas);
}

export function addIdea(root, fields, now = new Date()) {
  const c = check(fields, { requireTitle: true });
  if (c.error) return c.error;
  return withLock(root, () => {
    const data = read(root);
    if (data.ideas.length >= LIMITS.ideas) return fail("BAD_REQUEST", `there are already ${LIMITS.ideas} ideas; drop or delete some first`);
    const at = now.toISOString();
    const idea = { id: randomUUID().slice(0, 8), status: "idea", notes: "", tags: [], due: null, company: "", ...c.value, created: at, updated: at };
    data.ideas.push(idea);
    write(root, data);
    return { ok: true, idea };
  });
}

/** Change any of title, notes, status, tags, due, company. An unchanged patch is a no-op and does not touch `updated`. */
export function updateIdea(root, id, patch, now = new Date()) {
  const c = check(patch || {}, { requireTitle: false });
  if (c.error) return c.error;
  return withLock(root, () => {
    const data = read(root);
    const idea = data.ideas.find((i) => i.id === id);
    if (!idea) return fail("NOT_FOUND", `no idea ${id}`);
    const changed = Object.entries(c.value).filter(([k, v]) => JSON.stringify(idea[k]) !== JSON.stringify(v));
    if (!changed.length) return { ok: true, noop: true, idea };
    for (const [k, v] of changed) idea[k] = v;
    idea.updated = now.toISOString();
    write(root, data);
    return { ok: true, noop: false, idea };
  });
}

export const moveIdea = (root, id, status, now) => updateIdea(root, id, { status }, now);
/** Drop is a soft delete: the idea disappears from the lists and can be restored. */
export const dropIdea = (root, id, now) => updateIdea(root, id, { status: "dropped" }, now);

/** Permanent removal, for an idea already dropped. A live idea must be dropped first so one click never destroys notes. */
export function purgeIdea(root, id) {
  return withLock(root, () => {
    const data = read(root);
    const idea = data.ideas.find((i) => i.id === id);
    if (!idea) return fail("NOT_FOUND", `no idea ${id}`);
    if (idea.status !== "dropped") return fail("INVALID_TRANSITION", "drop the idea first; only a dropped idea can be removed for good");
    data.ideas = data.ideas.filter((i) => i.id !== id);
    write(root, data);
    return { ok: true };
  });
}

/** Counts for the sidebar: ideas that are not done or dropped, and how many of those are overdue. */
export function ideaCounts(root, today) {
  const open = listIdeas(root).filter((i) => i.status !== "done");
  return { open: open.length, doing: open.filter((i) => i.status === "doing").length, overdue: open.filter((i) => i.due && i.due < today).length };
}
