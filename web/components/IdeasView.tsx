"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Idea, IdeaPatch, IdeaResult, IdeaStatus } from "@/lib/types";
import { MoveProvider, useMove } from "./useMove";

const LANES: { key: IdeaStatus; title: string; hint: string; empty: string }[] = [
  { key: "doing", title: "Doing", hint: "What you are on now.", empty: "Nothing in progress." },
  { key: "planned", title: "Planned", hint: "Decided, with a date if it has one.", empty: "Nothing planned." },
  { key: "idea", title: "Ideas", hint: "Loose thoughts. Plan one when it earns the time.", empty: "No loose ideas. Add one above." },
  { key: "done", title: "Done", hint: "Finished.", empty: "Nothing finished yet." },
];
const STATUS_LABEL: Record<IdeaStatus, string> = { idea: "Idea", planned: "Planned", doing: "Doing", done: "Done", dropped: "Dropped" };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const nice = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

function dueLabel(due: string | null, today: string): { text: string; late: boolean } | null {
  if (!due) return null;
  const d = dayDiff(due, today);
  if (d < 0) return { text: `overdue ${-d} ${d === -1 ? "day" : "days"}`, late: true };
  if (d === 0) return { text: "due today", late: false };
  if (d === 1) return { text: "due tomorrow", late: false };
  return { text: d <= 14 ? `due in ${d} days` : `due ${nice(due)}`, late: false };
}

async function call(url: string, method: string, body?: unknown): Promise<IdeaResult> {
  try {
    const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return (await res.json()) as IdeaResult;
  } catch {
    return { ok: false, code: "NETWORK", message: "Can't reach the board server. Check that it is still running." };
  }
}
const fail = (r: Extract<IdeaResult, { ok: false }>) => (r.code === "LOCKED" ? "Another write is in progress. Try again in a moment." : r.message);

function Row({ idea, today, open, selected, onToggle, onSelect }: { idea: Idea; today: string; open: boolean; selected: boolean; onToggle: () => void; onSelect: () => void }) {
  const { say } = useMove();
  const router = useRouter();
  const [f, setF] = useState({ title: idea.title, notes: idea.notes, due: idea.due ?? "", tags: idea.tags.join(", "), company: idea.company });
  const [saving, setSaving] = useState(false);
  useEffect(() => { setF({ title: idea.title, notes: idea.notes, due: idea.due ?? "", tags: idea.tags.join(", "), company: idea.company }); }, [idea]);

  const patch = async (p: IdeaPatch, say_?: (id: string) => void) => {
    setSaving(true);
    const r = await call(`/api/ideas/${idea.id}`, "PATCH", p);
    setSaving(false);
    if (!r.ok) { say(fail(r), "error"); return false; }
    router.refresh();
    say_?.(idea.id);
    return true;
  };
  const pending = (): IdeaPatch => {
    const p: IdeaPatch = {};
    if (f.title !== idea.title) p.title = f.title;
    if (f.notes !== idea.notes) p.notes = f.notes;
    if (f.due !== (idea.due ?? "")) p.due = f.due || null;
    if (f.tags !== idea.tags.join(", ")) p.tags = f.tags.split(",").map((t) => t.trim()).filter(Boolean);
    if (f.company !== idea.company) p.company = f.company;
    return p;
  };
  const saveFields = async () => { const p = pending(); if (Object.keys(p).length) await patch(p); };
  const setStatus = async (status: IdeaStatus) => {
    const prev = idea.status;
    // Any edit you have not saved yet goes in the same request, so a click never races a blur-save.
    await patch({ ...pending(), status }, () => say(status === "dropped" ? "Dropped. It is kept, and you can restore it." : `Moved to ${STATUS_LABEL[status]}.`, "ok", { label: status === "dropped" ? "Restore" : "Undo", run: () => { void call(`/api/ideas/${idea.id}`, "PATCH", { status: prev }).then(() => router.refresh()); } }));
  };
  const due = dueLabel(idea.due, today);

  return (
    <li className={`row ${open ? "open" : ""} ${selected ? "sel" : ""} ${idea.status === "done" ? "finished" : ""}`} onMouseDown={onSelect}>
      <button className="head idea" aria-expanded={open} onClick={onToggle}>
        <span className="main">
          <span className="title"><span className="mark">{idea.title}</span></span>
          {(idea.tags.length > 0 || idea.company) && <span className="role">{[idea.company, ...idea.tags.map((t) => `#${t}`)].filter(Boolean).join("  ")}</span>}
        </span>
        <span className="side">
          {due && <span className={`clock ${due.late ? "late" : ""}`}><span className="clocktext">{due.text}</span></span>}
          {!open && idea.notes && <span className="meta">has notes</span>}
        </span>
      </button>
      {open && (
        <div className="body ideabody">
          <label className="field"><span>Title</span><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} onBlur={saveFields} maxLength={140} /></label>
          <label className="field wide"><span>Notes</span><textarea value={f.notes} rows={Math.min(14, Math.max(4, f.notes.split("\n").length + 1))} onChange={(e) => setF({ ...f, notes: e.target.value })} onBlur={saveFields}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void saveFields(); } }} placeholder="Plain text. The plan, the next step, what you found out." /></label>
          <div className="fields">
            <label className="field"><span>Due</span><input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} onBlur={saveFields} /></label>
            <label className="field"><span>Tags</span><input value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} onBlur={saveFields} placeholder="sms, career" /></label>
            <label className="field"><span>Company</span><input value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} onBlur={saveFields} placeholder="optional" /></label>
          </div>
          <div className="actions">
            {(["idea", "planned", "doing", "done"] as IdeaStatus[]).map((s) => (
              <button key={s} className={`btn ${idea.status === s ? "primary" : "plain"}`} disabled={saving || idea.status === s} aria-pressed={idea.status === s} onMouseDown={(e) => e.preventDefault()} onClick={() => setStatus(s)}>{STATUS_LABEL[s]}</button>
            ))}
            <button className="btn danger" disabled={saving} onMouseDown={(e) => e.preventDefault()} onClick={() => setStatus("dropped")}>Drop</button>
            <span className="saved" aria-live="polite">{saving ? "Saving…" : ""}</span>
          </div>
        </div>
      )}
    </li>
  );
}

function DroppedRow({ idea }: { idea: Idea }) {
  const { say } = useMove();
  const router = useRouter();
  return (
    <li className="row dropped">
      <div className="head static idea">
        <span className="main"><span className="title"><span className="struck">{idea.title}</span></span></span>
        <span className="side">
          <button className="btn plain small" onClick={async () => { const r = await call(`/api/ideas/${idea.id}`, "PATCH", { status: "idea" }); if (r.ok) { say("Restored as an idea."); router.refresh(); } else say(fail(r), "error"); }}>Restore</button>
          <button className="btn danger small" onClick={async () => { if (!window.confirm("Delete this idea and its notes for good?")) return; const r = await call(`/api/ideas/${idea.id}`, "DELETE"); if (r.ok) { say("Deleted for good."); router.refresh(); } else say(fail(r), "error"); }}>Delete for good</button>
        </span>
      </div>
    </li>
  );
}

function Board({ ideas, today }: { ideas: Idea[]; today: string }) {
  const { say } = useMove();
  const router = useRouter();
  const [line, setLine] = useState("");
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [showDropped, setShowDropped] = useState(false);
  const addRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const live = ideas.filter((i) => i.status !== "dropped");
  const tags = useMemo(() => [...new Set(live.flatMap((i) => i.tags))].sort(), [live]);
  const visible = useMemo(() => {
    const n = q.trim().toLowerCase();
    return live.filter((i) => (!tag || i.tags.includes(tag)) && (!n || `${i.title} ${i.notes} ${i.company} ${i.tags.join(" ")}`.toLowerCase().includes(n)));
  }, [live, q, tag]);
  const flat = LANES.flatMap((l) => (l.key === "done" && !showDone ? [] : visible.filter((i) => i.status === l.key)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = /input|textarea|select/i.test(t.tagName) || t.isContentEditable;
      if (typing || e.metaKey || e.ctrlKey || e.altKey) { if (e.key === "Escape") (t as HTMLElement).blur(); return; }
      const k = e.key.toLowerCase();
      if (k === "n") { e.preventDefault(); addRef.current?.focus(); }
      else if (k === "/") { e.preventDefault(); searchRef.current?.focus(); }
      else if (k === "j" || k === "k") {
        e.preventDefault();
        const i = flat.findIndex((x) => x.id === sel);
        const next = flat[Math.max(0, Math.min(flat.length - 1, i + (k === "j" ? 1 : -1)))];
        if (next) setSel(next.id);
      } else if (k === "enter" && sel && t.tagName !== "BUTTON") { e.preventDefault(); setOpen((o) => (o === sel ? null : sel)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flat, sel]);

  const add = async () => {
    if (!line.trim() || adding) return;
    setAdding(true);
    const r = await call("/api/ideas", "POST", { quick: line });
    setAdding(false);
    if (!r.ok) { say(fail(r), "error"); return; }
    setLine(""); setOpen(r.idea?.id ?? null); setSel(r.idea?.id ?? null);
    say("Added.");
    router.refresh();
  };

  const dropped = ideas.filter((i) => i.status === "dropped");
  return (
    <>
      <header className="pagehead"><h1>Ideas and plans</h1><p className="count">{live.filter((i) => i.status !== "done").length} open</p></header>
      <p className="hint">Notes about the search that are not a job: people to ask, posts to write, dates to check. Nothing here changes a job.</p>

      <div className="addline">
        <input ref={addRef} value={line} onChange={(e) => setLine(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void add(); }} placeholder="Add an idea, then press Enter. Use #tags and 'by 2026-12-01'." aria-label="Add an idea" maxLength={300} />
        <button className="btn primary" disabled={!line.trim() || adding} onClick={add}>{adding ? "Adding…" : "Add"}</button>
      </div>

      {live.length > 0 && (
        <div className="searchline">
          <input ref={searchRef} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ideas and notes" aria-label="Search ideas and notes" />
          {tags.length > 0 && (
            <span className="tagrow">
              {tags.map((t) => <button key={t} className={`chipbtn ${tag === t ? "on" : ""}`} aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)}>#{t}</button>)}
            </span>
          )}
          <span className="keys">n adds, / searches, j and k move, Enter opens</span>
        </div>
      )}

      {LANES.map((lane) => {
        const items = visible.filter((i) => i.status === lane.key);
        const total = live.filter((i) => i.status === lane.key).length;
        const collapsed = lane.key === "done" && !showDone;
        if (live.length === 0 && lane.key !== "idea") return null;
        return (
          <section key={lane.key} className="lane">
            <div className="lanehead">
              <h2>{lane.title}</h2><span className="count">{total}</span>
              {lane.key === "done" && total > 0 && <button className="textlink" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide" : "Show"}</button>}
            </div>
            {!collapsed && (items.length === 0
              ? <p className="quiet">{q || tag ? "Nothing here matches." : lane.empty}</p>
              : <ul className="ledger">{items.map((i) => <Row key={i.id} idea={i} today={today} open={open === i.id} selected={sel === i.id} onToggle={() => { setSel(i.id); setOpen(open === i.id ? null : i.id); }} onSelect={() => setSel(i.id)} />)}</ul>)}
          </section>
        );
      })}

      {dropped.length > 0 && (
        <section className="lane">
          <div className="lanehead"><h2>Dropped</h2><span className="count">{dropped.length}</span><button className="textlink" onClick={() => setShowDropped(!showDropped)}>{showDropped ? "Hide" : "Show"}</button></div>
          {showDropped && <ul className="ledger">{dropped.map((i) => <DroppedRow key={i.id} idea={i} />)}</ul>}
        </section>
      )}
    </>
  );
}

export default function IdeasView({ ideas, today }: { ideas: Idea[]; today: string }) {
  return <MoveProvider><Board ideas={ideas} today={today} /></MoveProvider>;
}
