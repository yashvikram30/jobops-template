"use client";
import { createContext, useCallback, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import type { Action, MoveRequest, MoveResult, WorkRequest } from "@/lib/types";

type Toast = { id: number; tone: "ok" | "warn" | "error"; text: string; detail?: string; undoId?: string | null; action?: { label: string; run: () => void } };
type Ctx = {
  /** Run a card's action (move, work, proceed). Resolves true when it was recorded. */
  act: (a: Action) => Promise<boolean>;
  undo: (id: string) => Promise<void>;
  copy: (text: string, what: string) => Promise<void>;
  reveal: (slug: string) => Promise<void>;
  say: (text: string, tone?: Toast["tone"], action?: Toast["action"]) => void;
  busy: string | null;
};
const MoveContext = createContext<Ctx | null>(null);
let seq = 0;

const VERB: Record<MoveRequest["to"], string> = {
  passed: "Passed", applied: "Marked sent", drafted: "Moved to Drafts", "followed-up": "Marked followed up", ghosted: "Marked ghosted", replied: "Marked replied",
  screening: "Marked screening", interview: "Marked interview", offer: "Marked offer", rejected: "Marked rejected", closed: "Marked closed", hold: "Put on hold",
};
const shortName = (c: string) => c.replace(/\s*\(.*?\)\s*/g, " ").trim();

/** What went wrong, and what to do, in the interface's own voice. */
function explain(r: Extract<MoveResult, { ok: false }>, company: string): string {
  switch (r.code) {
    case "AMBIGUOUS": return `${shortName(company)} has several postings and this card could not tell which one you meant. Reload the board and try again.`;
    case "NOT_FOUND": return /changed since/.test(r.message) ? "This line changed on disk after the board loaded. Reload the board and try again." : r.message;
    case "LOCKED": return "Another write is in progress. Try again in a moment.";
    case "CONFLICT": return "Can't undo: a line was edited by hand after the move. Fix it in the file.";
    case "NETWORK": return "Can't reach the board server. Check that it is still running.";
    case "IO": return `Nothing was written. ${r.message}`;
    default: return r.message;
  }
}

/** Wraps a page: every button goes through here, so errors and Undo behave the same everywhere. */
export function MoveProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const push = useCallback((t: Omit<Toast, "id">, ms = 8000) => {
    const id = ++seq;
    setToasts((x) => [...x.slice(-2), { ...t, id }]);
    if (ms) setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), ms);
  }, []);

  const post = async (url: string, body: unknown): Promise<MoveResult> => {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return (await res.json()) as MoveResult;
    } catch {
      return { ok: false, code: "NETWORK", message: "network" };
    }
  };

  const act = useCallback(async (a: Action) => {
    if (a.kind === "move" && a.confirm && !window.confirm(a.confirm)) return false;
    const company = a.kind === "proceed" ? "" : a.request.company;
    setBusy(`${a.kind}:${a.kind === "proceed" ? a.hash : `${company}:${a.kind === "move" ? a.request.to : "work"}`}`);

    if (a.kind === "proceed") {
      const r = await post("/api/jobs/proceed", { hash: a.hash, on: a.on });
      setBusy(null);
      if (r.ok) router.refresh(); else push({ tone: "error", text: explain(r, ""), detail: r.message }, 12000);
      return r.ok;
    }

    const r = a.kind === "work" ? await post("/api/jobs/work", a.request satisfies WorkRequest) : await post("/api/jobs/move", a.request);
    setBusy(null);
    if (!r.ok) { push({ tone: "error", text: explain(r, company), detail: r.message }, 16000); return false; }

    const name = shortName(company);
    const warn = r.warnings.length ? ` ${r.warnings.join(" ")}` : "";
    let text: string;
    if (a.kind === "work") {
      text = r.noop ? `${name} is already in Drafts.${warn}`
        : r.dispatched ? `Moved ${name} to Drafts. Claude is working on it now.${warn}`
        : `Moved ${name} to Drafts. No session is listening, so Claude will pick it up next session.${warn}`;
    } else {
      text = r.noop ? `${name} was already ${VERB[a.request.to].replace(/^(Marked|Moved to) /, "").toLowerCase()}. Nothing changed.${warn}` : `${VERB[a.request.to]} ${name}.${warn}`;
    }
    push({ tone: r.warnings.length ? "warn" : "ok", text, detail: r.summary, undoId: r.noop ? null : r.id });
    router.refresh();
    return true;
  }, [push, router]);

  const undo = useCallback(async (id: string) => {
    setBusy(`undo:${id}`);
    const r = await post("/api/jobs/undo", { id });
    setBusy(null);
    if (r.ok) { push({ tone: r.warnings.length ? "warn" : "ok", text: `Undone. ${r.warnings.join(" ")}`.trim(), detail: r.summary }, 7000); router.refresh(); }
    else push({ tone: "error", text: explain(r, ""), detail: r.message }, 16000);
  }, [push, router]);

  const copy = useCallback(async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); push({ tone: "ok", text: `Copied ${what}.` }, 3500); }
    catch { push({ tone: "error", text: "Could not copy. Select the text and copy it by hand." }, 8000); }
  }, [push]);

  const reveal = useCallback(async (slug: string) => {
    const r = await post("/api/open", { slug });
    if (!r.ok) push({ tone: "error", text: `Could not open the folder. ${r.message}` }, 8000);
  }, [push]);

  const say = useCallback((text: string, tone: Toast["tone"] = "ok", action?: Toast["action"]) => push({ tone, text, action }, action ? 9000 : 4000), [push]);

  return (
    <MoveContext.Provider value={{ act, undo, copy, reveal, say, busy }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`} title={t.detail}>
            <span>{t.text}</span>
            {t.undoId && <button className="textbtn" onClick={() => undo(t.undoId!)}>Undo</button>}
            {t.action && <button className="textbtn" onClick={() => { t.action!.run(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>{t.action.label}</button>}
            <button className="dismiss" aria-label="Dismiss" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>×</button>
          </div>
        ))}
      </div>
    </MoveContext.Provider>
  );
}

export function useMove(): Ctx {
  const c = useContext(MoveContext);
  if (!c) throw new Error("useMove must be used inside MoveProvider");
  return c;
}
