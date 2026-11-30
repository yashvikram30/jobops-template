"use client";
import { useMemo, useState } from "react";
import type { ListRow } from "@/lib/types";
import { MoveProvider, useMove } from "./useMove";
import { GmailLinks, Referrals } from "./parts";

function Undo({ id }: { id?: string }) {
  const { undo, busy } = useMove();
  if (!id) return null;
  return <button className="btn plain small" disabled={busy !== null} onClick={(e) => { e.stopPropagation(); undo(id); }}>{busy === `undo:${id}` ? "Undoing…" : "Undo"}</button>;
}

function Item({ r, kind }: { r: ListRow; kind: "applied" | "passed" }) {
  const { reveal } = useMove();
  const [open, setOpen] = useState(false);
  const expandable = kind === "applied";
  const refs = r.referrals?.people.length ?? 0;
  const head = (
    <>
      <span className={`grade g${r.grade}`}>{r.grade === "?" ? "–" : r.grade}</span>
      <span className="main">
        <span className="title"><span className={kind === "passed" ? "struck" : "mark"}>{r.company}</span></span>
        {r.role && <span className="role">{r.role}</span>}
      </span>
      <span className="side">
        {kind === "applied" && <span className={`state s-${r.status}`}>{r.status.replace("-", " ")}</span>}
        <span className="meta">{kind === "applied" ? [r.date, r.followUp && r.followUp !== "none" ? `follow up ${r.followUp}` : ""].filter(Boolean).join(", ") : r.date ? `passed ${r.date}` : ""}</span>
        {kind === "passed" && <Undo id={r.undoId} />}
      </span>
    </>
  );
  return (
    <li className={`row ${open ? "open sel" : ""}`}>
      {expandable ? <button className="head" aria-expanded={open} onClick={() => setOpen(!open)}>{head}</button> : <div className="head static">{head}</div>}
      {open && (
        <div className="body">
          <div className="cols">
            <div className="colmain">
              {r.channel && <p className="why">{r.channel}</p>}
              <GmailLinks links={r.gmail} />
              <div className="actions">{r.folder && <button className="btn ghost" onClick={() => reveal(r.folder.replace(/^applications\//, "").replace(/\/$/, ""))}>Open folder</button>}</div>
              {r.folder && <p className="folder">{r.folder}</p>}
            </div>
            {refs > 0 && <Referrals data={r.referrals} emptyHint="" />}
          </div>
        </div>
      )}
    </li>
  );
}

function Ledger({ rows, kind }: { rows: ListRow[]; kind: "applied" | "passed" }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => { const n = q.trim().toLowerCase(); return n ? rows.filter((r) => `${r.company} ${r.role} ${r.status}`.toLowerCase().includes(n)) : rows; }, [rows, q]);
  if (!rows.length) return <p className="empty">{kind === "applied" ? "Nothing has gone out yet. Mark a draft sent and it lands here." : "Nothing passed yet."}</p>;
  return (
    <>
      <div className="searchline"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === "applied" ? "Search by company, role or status" : "Search passed jobs"} aria-label="Search" />{kind === "applied" && <span className="keys">Open a row for its Gmail drafts, sent thread and replies.</span>}</div>
      {shown.length === 0 ? <p className="empty">Nothing here matches “{q}”.</p> : <ul className="ledger">{shown.map((r) => <Item key={r.id} r={r} kind={kind} />)}</ul>}
    </>
  );
}

export default function ListView({ rows, kind }: { rows: ListRow[]; kind: "applied" | "passed" }) {
  return <MoveProvider><Ledger rows={rows} kind={kind} /></MoveProvider>;
}
