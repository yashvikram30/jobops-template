"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Action, JobCard, Tab } from "@/lib/types";
import { MoveProvider, useMove } from "./useMove";
import { GmailLinks, Referrals, Steps } from "./parts";

const isPass = (a: Action) => a.kind === "move" && a.request.to === "passed";
const emptyRefs = (tab: string) => tab === "drafts" ? "No people on file for this company yet. Ask Claude to find three or more." : "No referral route yet. Work it and Claude will look for three or more.";

function Row({ card, tab, open, selected, onToggle, onSelect, rowRef }: { card: JobCard; tab: string; open: boolean; selected: boolean; onToggle: () => void; onSelect: () => void; rowRef: (el: HTMLLIElement | null) => void }) {
  const { act, busy } = useMove();
  const [striking, setStriking] = useState(false);

  const run = useCallback(async (a: Action) => {
    if (isPass(a)) setStriking(true);                    // the pen goes down first; the row leaves when the server confirms
    const ok = await act(a);
    if (!ok) setStriking(false);
  }, [act]);

  const refCount = card.referrals?.people.length ?? 0;
  return (
    <li ref={rowRef} className={`row ${open ? "open" : ""} ${selected ? "sel" : ""} ${striking ? "striking" : ""}`} onMouseDown={onSelect}>
      <button className="head" aria-expanded={open} onClick={onToggle}>
        <span className={`grade g${card.grade}`} aria-label={`Grade ${card.grade}`}>{card.grade === "?" ? "–" : card.grade}</span>
        <span className="main">
          <span className="title"><span className="mark">{card.company}</span></span>
          {card.role && <span className="role">{card.role}</span>}
        </span>
        <span className="side">
          {card.deadline && (
            <span className={`clock ${card.deadline.late ? "late" : ""}`}>
              <span className="clocktext">{card.deadline.label}</span>
              {!card.deadline.late && <span className="bar" aria-hidden><i style={{ width: `${Math.min(100, Math.max(8, (card.deadline.daysLeft / 3) * 100))}%` }} /></span>}
            </span>
          )}
          <span className="meta">
            {card.proceeding && <b className="proceeding">Proceeding</b>}
            {[...card.meta, refCount ? `${refCount} ${refCount === 1 ? "referral" : "referrals"}` : ""].filter(Boolean).join(", ")}
          </span>
        </span>
      </button>
      {open && (
        <div className="body">
          {card.warn && <p className="warn">{card.warn}</p>}
          <div className="cols">
            <div className="colmain">
              {card.why && <p className="why">{card.why}</p>}
              {card.readiness && (
                <p className="ready" aria-label="What is in the folder">
                  {card.readiness.map((r) => <span key={r.label} className={r.ok ? "ok" : "missing"}>{r.label}{r.ok ? "" : " missing"}</span>)}
                </p>
              )}
              <div className="actions">
                {card.actions.map((a) => (
                  <button key={a.label} className={`btn ${a.tone ?? "plain"}`} disabled={busy !== null} onClick={() => run(a)}>{a.label}</button>
                ))}
                {card.links.map((l) => <a key={l.href} className="btn ghost" href={l.href} target="_blank" rel="noreferrer">{l.label}</a>)}
              </div>
              <GmailLinks links={card.gmail} />
              {card.folder && <p className="folder">{card.folder}</p>}
              {card.steps && <Steps flow={card.steps} />}
            </div>
            <Referrals data={card.referrals} emptyHint={emptyRefs(tab)} />
          </div>
        </div>
      )}
    </li>
  );
}

function List({ tab, openId }: { tab: Tab; openId?: string }) {
  const { act, busy } = useMove();
  const start = openId ? tab.cards.findIndex((c) => c.id === openId) : -1;
  const [sel, setSel] = useState(Math.max(0, start));
  const [open, setOpen] = useState<string | null>(start >= 0 ? openId! : null);
  const [q, setQ] = useState("");
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  const search = useRef<HTMLInputElement>(null);

  const cards = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? tab.cards.filter((c) => `${c.company} ${c.role}`.toLowerCase().includes(needle)) : tab.cards;
  }, [tab.cards, q]);

  useEffect(() => {
    const i = openId ? tab.cards.findIndex((c) => c.id === openId) : -1;
    setSel(Math.max(0, i)); setOpen(i >= 0 ? openId! : null); setQ("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.key, openId]);
  useEffect(() => { if (sel > cards.length - 1) setSel(Math.max(0, cards.length - 1)); }, [cards.length, sel]);
  useEffect(() => { rows.current[sel]?.scrollIntoView({ block: "nearest" }); }, [sel]);

  useEffect(() => {
    const strike = (id: string) => rows.current[cards.findIndex((c) => c.id === id)];
    const press = async (card: JobCard, a: Action) => {
      if (isPass(a)) strike(card.id)?.classList.add("striking");
      const ok = await act(a);
      if (!ok) strike(card.id)?.classList.remove("striking");
    };
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = /input|textarea|select/i.test(t.tagName) || t.isContentEditable;
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); search.current?.focus(); return; }
      if (e.key === "Escape" && t === search.current) { setQ(""); search.current?.blur(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || typing) return;
      const k = e.key.toLowerCase();
      const card = cards[sel];
      if (k === "j" || k === "arrowdown") { e.preventDefault(); setSel((i) => Math.min(cards.length - 1, i + 1)); }
      else if (k === "k" || k === "arrowup") { e.preventDefault(); setSel((i) => Math.max(0, i - 1)); }
      else if (k === "enter" && card && t.tagName !== "BUTTON" && t.tagName !== "A") { e.preventDefault(); setOpen((o) => (o === card.id ? null : card.id)); }
      else if (card && busy === null) {
        const find = (f: (a: Action) => boolean) => card.actions.find(f);
        const a = k === "p" ? find(isPass) : k === "w" ? find((x) => x.kind === "work") : null;
        if (a) { e.preventDefault(); void press(card, a); return; }
        if (k === "g") { const g = card.gmail?.[0]; if (g) { e.preventDefault(); window.open(g.url, "_blank", "noopener"); } }
        if (k === "s" && card.steps) {
          const sent = card.steps.steps.find((s) => s.id === "sent")?.actions.find((x) => x.kind === "move");
          if (sent && sent.kind === "move") { e.preventDefault(); void press(card, { kind: "move", label: sent.label, request: sent.request, tone: "primary" }); }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cards, sel, busy, act]);

  if (tab.cards.length === 0) return <p className="empty">{tab.empty}</p>;
  return (
    <>
      <div className="searchline">
        <input ref={search} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search this list" aria-label="Search this list" />
        <span className="keys">{tab.key === "new" || tab.key === "lower" ? "j and k move, Enter opens, w works it, p passes, / searches" : tab.key === "drafts" ? "j and k move, Enter opens, p passes, s marks sent after Proceed, g opens Gmail" : "j and k move, Enter opens, g opens Gmail"}</span>
      </div>
      {cards.length === 0 ? <p className="empty">Nothing here matches “{q}”.</p> : (
        <ul className="ledger">
          {cards.map((c, i) => (
            <Row key={c.id} card={c} tab={tab.key} open={open === c.id} selected={i === sel} onSelect={() => setSel(i)}
              onToggle={() => { setSel(i); setOpen(open === c.id ? null : c.id); }} rowRef={(el) => { rows.current[i] = el; }} />
          ))}
        </ul>
      )}
    </>
  );
}

export default function BoardView({ tab, openId }: { tab: Tab; openId?: string }) {
  return (
    <MoveProvider>
      <header className="pagehead">
        <h1>{tab.title}</h1>
        <p className="count">{tab.cards.length === 0 ? "None" : `${tab.cards.length} ${tab.key === "drafts" ? "waiting" : "to decide"}`}</p>
      </header>
      <p className="hint">{tab.hint}</p>
      <List tab={tab} openId={openId} />
    </MoveProvider>
  );
}
