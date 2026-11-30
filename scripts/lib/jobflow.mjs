/**
 * jobflow.mjs: what a press of "Work it" does, as one tested unit.
 *
 *   1. moveJob(to: "drafted"): the lead is decided ([d]) and a drafted tracker row holds it in Drafts, where
 *      it can be passed or taken forward. This is the engine, so it is exact, locked and journalled.
 *   2. Hand the work to Claude: straight to the live session when one is listening, otherwise an intent for
 *      the next session. Never both, never silently neither.
 *   3. Remember what was queued on the journal entry, so Undo can take it back if the session has not started.
 *
 * Nothing here sends, submits or messages anyone.
 */
import { DEFAULT_ROOT_FOR_FLOW } from "./jobflow-root.mjs";
import { moveJob, undoMove, annotateJournal, getEntry } from "./transitions.mjs";
import { session, dispatch, queueIntent, cancelWork } from "./bridge.mjs";

export function workIt({ company, leadHash, info = {}, cardId = "", title = "", slug = "" }, { root = DEFAULT_ROOT_FOR_FLOW } = {}) {
  const move = moveJob({ company, to: "drafted", leadHash, info }, { root });
  if (!move.ok) return move;
  if (move.noop) return { ok: true, noop: true, id: null, summary: "already in Drafts", dispatched: false, queued: null, warnings: [] };

  const warnings = [...(move.warnings || [])];
  let work = null;
  try {
    if (session(root).live) {
      const d = dispatch(root, { cmd: "work", args: company, label: `Work it: ${company}`, slug: slug || company, cardId });
      if (d.ok) work = { via: "session", id: d.id };
    }
    if (!work) {
      const id = cardId || `work-${move.id}`;
      queueIntent(root, { id, company, kind: "lead", title, note: "Work it from the board: research, resume, cover letter, outreach and a referral route." });
      work = { via: "intent", id };
    }
    annotateJournal(move.id, { work }, { root });
  } catch (err) {
    warnings.push(`It is in Drafts, but the request to Claude could not be queued (${err.message}). Ask in chat: work ${company}.`);
  }
  return {
    ok: true, noop: false, id: move.id, summary: move.summary, warnings, github: move.github,
    dispatched: work?.via === "session", queued: work,
  };
}

/** Undo the move, and withdraw the work request if the session has not started on it. */
export function undoWork(id, { root = DEFAULT_ROOT_FOR_FLOW } = {}) {
  const entry = getEntry(id, { root });
  const r = undoMove(id, { root });
  if (!r.ok) return r;
  const warnings = [...(r.warnings || [])];
  if (entry?.meta?.work) {
    const c = cancelWork(root, entry.meta.work);
    if (!c.cancelled) warnings.push(`Claude's request could not be withdrawn: ${c.why}.`);
  }
  return { ...r, warnings };
}
