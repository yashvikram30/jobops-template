/**
 * bridge.mjs: how a button on the board reaches Claude. The same files the old board and `/go-live` use:
 *
 *   control/session.json   heartbeat written every 2s by the session's watcher. Older than 30s means dead.
 *   control/queue.json     commands for the live session (status pending, running, done, failed, cancelled)
 *   inbox/intents.json     the fallback when nobody is listening: picked up at the next session start
 *
 * A button never silently does nothing: with no live session the request is queued as an intent and the
 * caller says so. A press means research, draft, tailor. It never means send, submit or DM.
 */
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWrite, withLock } from "./transitions.mjs";

export const BEAT_STALE_MS = 30_000;
const readJSON = (p, d) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return d; } };
const write = (root, rel, obj) => { mkdirSync(join(root, rel.split("/").slice(0, -1).join("/")), { recursive: true }); atomicWrite(join(root, rel), JSON.stringify(obj, null, 2) + "\n"); };

/** Is a session listening right now? The answer is the age of a heartbeat, never a claim. */
export function session(root, now = Date.now()) {
  const s = readJSON(join(root, "control", "session.json"), null);
  if (!s) return { live: false, reason: "no session has gone live" };
  const age = now - new Date(s.beat || s.started || 0).getTime();
  if (!(age <= BEAT_STALE_MS)) return { live: false, stale: true, age: Math.round(age / 1000), reason: `the last heartbeat was ${Math.round(age / 1000)}s ago` };
  return { live: true, age: Math.round(age / 1000), ...s };
}

/** Queue one command for the live session. Refused when nothing is listening. */
export function dispatch(root, { cmd, args = "", label = "", slug = "", cardId = "" }, now = Date.now()) {
  const sess = session(root, now);
  if (!sess.live) return { ok: false, reason: sess.reason };
  return withLock(root, () => {
    const q = readJSON(join(root, "control", "queue.json"), { commands: [] });
    q.commands ||= [];
    const id = randomUUID().replace(/-/g, "").slice(0, 12);
    q.commands.push({ id, cmd, args, label: label || cmd, slug, cardId, q: "", origin: "board", status: "pending", queued: new Date(now).toISOString() });
    write(root, "control/queue.json", q);
    return { ok: true, id };
  });
}

/** The fallback for "nobody is listening": one unhandled intent per card, picked up next session. */
export function queueIntent(root, { id, company, kind = "lead", title = "", note = "" }, now = Date.now()) {
  return withLock(root, () => {
    const store = readJSON(join(root, "inbox", "intents.json"), { intents: [] });
    store.intents = (store.intents || []).filter((x) => x.id !== id);
    store.intents.push({ id, company, kind, queued: new Date(now).toISOString(), title, note, handled: false });
    write(root, "inbox/intents.json", store);
    return { ok: true, id };
  });
}

/**
 * Take back a work request. A pending command or an unhandled intent is cancelled; one the session has
 * already claimed cannot be, and the caller is told so rather than led to believe the work stopped.
 */
export function cancelWork(root, ref) {
  if (!ref?.id) return { cancelled: false, why: "no request was queued" };
  return withLock(root, () => {
    if (ref.via === "session") {
      const q = readJSON(join(root, "control", "queue.json"), { commands: [] });
      const c = (q.commands || []).find((x) => x.id === ref.id);
      if (!c) return { cancelled: false, why: "the command is no longer in the queue" };
      if (c.status !== "pending") return { cancelled: false, why: `the session has already ${c.status === "running" ? "started" : c.status} it` };
      c.status = "cancelled"; c.finished = new Date().toISOString(); c.result = "cancelled from the board (undo)";
      write(root, "control/queue.json", q);
      return { cancelled: true };
    }
    const store = readJSON(join(root, "inbox", "intents.json"), { intents: [] });
    const i = (store.intents || []).find((x) => x.id === ref.id);
    if (!i) return { cancelled: false, why: "the intent is no longer in the list" };
    if (i.handled) return { cancelled: false, why: "a session has already picked it up" };
    store.intents = store.intents.filter((x) => x.id !== ref.id);
    write(root, "inbox/intents.json", store);
    return { cancelled: true };
  });
}

export const hasControlDir = (root) => existsSync(join(root, "control"));
