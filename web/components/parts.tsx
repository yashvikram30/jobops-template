"use client";
import type { GmailLink, RefPerson, RefSummary, Step, StepAction } from "@/lib/types";
import { useMove } from "./useMove";

export function GmailLinks({ links }: { links?: GmailLink[] }) {
  if (!links?.length) return null;
  return (
    <p className="gmail">
      {links.map((l) => <a key={l.label} href={l.url} target="_blank" rel="noreferrer" className={l.primary ? "gl primary" : "gl"}>{l.label}</a>)}
    </p>
  );
}

function Person({ p }: { p: RefPerson }) {
  const { copy } = useMove();
  const facts = [p.degree && `${p.degree} connection`, p.mutuals && `${p.mutuals} mutuals`].filter(Boolean).join(", ");
  return (
    <li className={`person g-${p.group}`}>
      <div className="pname">
        {p.url ? <a href={p.url} target="_blank" rel="noreferrer">{p.name}</a> : p.name}
        <span className="prole">{p.role}</span>
      </div>
      <div className="pstate"><span className={`dot d-${p.group}`} aria-hidden />{p.stateText}{p.nudgeDue ? ". Nudge due" : ""}</div>
      {(facts || p.why) && <div className="pwhy">{[facts, p.why].filter(Boolean).join(". ")}</div>}
      {p.drafts.length > 0 && (
        <div className="pdrafts">
          {p.drafts.map((d, i) => <button key={i} className="chipbtn" onClick={() => copy(d.text, `the ${d.label.toLowerCase()} for ${p.name}`)}>Copy {d.label.toLowerCase()}</button>)}
        </div>
      )}
    </li>
  );
}

/** People who can refer you for a posting, from inbox/referrals.md, best route first. */
export function Referrals({ data, emptyHint }: { data?: { people: RefPerson[]; summary: RefSummary }; emptyHint: string }) {
  const people = data?.people ?? [];
  const mine = people.filter((p) => p.scope === "posting");
  const other = people.filter((p) => p.scope === "company");
  return (
    <section className="refs" aria-label="People who can refer you">
      <h4>People who can refer you</h4>
      {people.length === 0 ? <p className="quiet">{emptyHint}</p> : (
        <>
          {mine.length > 0 && <ul>{mine.map((p) => <Person key={p.name + p.date} p={p} />)}</ul>}
          {other.length > 0 && (<><p className="quiet sub">Same company, another posting</p><ul>{other.map((p) => <Person key={p.name + p.date} p={p} />)}</ul></>)}
        </>
      )}
    </section>
  );
}

function StepButton({ a }: { a: StepAction }) {
  const { act, copy, reveal, busy } = useMove();
  if (a.kind === "open") return <a className="btn ghost" href={a.url} target="_blank" rel="noreferrer">{a.label}</a>;
  if (a.kind === "file") return <a className="btn ghost" href={`/api/file?slug=${encodeURIComponent(a.slug)}&name=${encodeURIComponent(a.name)}`} target="_blank" rel="noreferrer">{a.label}</a>;
  if (a.kind === "reveal") return <button className="btn ghost" onClick={() => reveal(a.slug)}>{a.label}</button>;
  if (a.kind === "copy") return <button className="btn ghost" onClick={() => copy(a.text, "the email")}>{a.label}</button>;
  if (a.kind === "ask") return <button className="btn ghost" onClick={() => copy(a.text, "the request. Paste it into the chat with Claude")}>{a.label}</button>;
  return <button className="btn primary" disabled={busy !== null} onClick={() => act({ kind: "move", label: a.label, request: a.request, tone: "primary" })}>{busy ? "Saving…" : a.label}</button>;
}

/** The sequence after Proceed. It is a real sequence, so the steps are numbered. */
export function Steps({ flow }: { flow: { steps: Step[]; current: number } }) {
  return (
    <section className="flow" aria-label="Next steps">
      <h4>Next steps</h4>
      <ol>
        {flow.steps.map((s, i) => (
          <li key={s.id} className={`st ${s.state} ${i === flow.current ? "now" : ""}`} aria-current={i === flow.current ? "step" : undefined}>
            <div className="sthead"><span className="stt">{s.title}</span><span className="sts">{s.state === "done" ? "Done" : s.state === "blocked" ? "Waiting on Claude" : i === flow.current ? "Do this now" : ""}</span></div>
            <p className="std">{s.detail}</p>
            {s.actions.length > 0 && <div className="sta">{s.actions.map((a, k) => <StepButton key={k} a={a} />)}</div>}
          </li>
        ))}
      </ol>
    </section>
  );
}
