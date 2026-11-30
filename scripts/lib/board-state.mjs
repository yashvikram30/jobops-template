/**
 * board-state.mjs: the few things the board remembers that are not a job's state. Today that is one set:
 * which drafts you chose to proceed with (so their next steps stay open). Keyed by the draft's tracker-row
 * hash (transitions.mjs `lineHash`), which stays the same when the row moves from drafted to sent.
 *
 * Not a source of truth for anything in leads.md or tracker.md. Losing this file loses only "proceeding".
 */
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, withLock } from "./transitions.mjs";

const FILE = "inbox/.web-state.json";
const HASH = /^[a-f0-9]{12}$/;
const read = (root) => { try { const s = JSON.parse(readFileSync(join(root, FILE), "utf8")); return { proceeding: {}, ...s }; } catch { return { proceeding: {} }; } };

export const proceedingSet = (root) => new Set(Object.keys(read(root).proceeding || {}));

export function setProceeding(root, hash, on, day = new Date().toISOString().slice(0, 10)) {
  if (!HASH.test(String(hash))) return { ok: false, code: "BAD_REQUEST", message: "that is not a draft id" };
  return withLock(root, () => {
    const s = read(root);
    s.proceeding ||= {};
    const had = !!s.proceeding[hash];
    if (on) s.proceeding[hash] = day; else delete s.proceeding[hash];
    if (had === !!on) return { ok: true, noop: true };
    mkdirSync(join(root, "inbox"), { recursive: true });
    atomicWrite(join(root, FILE), JSON.stringify(s, null, 2) + "\n");
    return { ok: true, noop: false };
  });
}
