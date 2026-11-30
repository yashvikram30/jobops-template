import Link from "next/link";
import { getWorkNow } from "@/lib/jobops";
import type { WorkRow } from "@/lib/types";
import CopyNow from "@/components/CopyNow";

export const dynamic = "force-dynamic";

const TAB_LABEL: Record<string, string> = { drafts: "Open in Drafts", new: "Open in New leads", lower: "Open in Lower grades", followups: "Open in Follow-ups" };

function Row({ r }: { r: WorkRow }) {
  const href = r.cardId ? `/?tab=${r.tab}&open=${encodeURIComponent(r.cardId)}` : null;
  return (
    <li className={`wn t${r.tier}`}>
      <div className="wnhead">
        {r.grade && <span className={`grade g${r.grade}`}>{r.grade}</span>}
        <h3>{r.who}</h3>
        {r.sub && <span className="prole">{r.sub}</span>}
      </div>
      {r.job && <p className="quiet">{r.job}</p>}
      <ul className="why-list">
        {r.reasons.map((x, i) => <li key={i}><b className={`k ${x.kind.replace(/\s+/g, "-")}`}>{x.kind}</b> {x.text}</li>)}
      </ul>
      {r.message && <CopyNow label={r.message.label} text={r.message.text} who={r.who.split(" ")[0]} />}
      <div className="actions">
        {href && <Link className="btn plain small" href={href}>{TAB_LABEL[r.tab] ?? "Open"}</Link>}
        {r.url && <a className="btn ghost" href={r.url} target="_blank" rel="noreferrer">Open LinkedIn profile</a>}
      </div>
    </li>
  );
}

export default async function Page() {
  const w = await getWorkNow();
  const now = w.rows.filter((r) => r.tier === 1);
  const soon = w.rows.filter((r) => r.tier === 2);
  return (
    <>
      <header className="pagehead"><h1>Work now</h1><p className="count">{w.counts.now} to do now, {w.counts.soon} soon</p></header>
      <p className="hint">What needs your hands today, across every list. This page only reads: nothing on it sends or changes anything.</p>
      {w.rows.length === 0 && <p className="empty">Nothing needs you right now. Press Work it on a new lead, or run /jobsearch to find some.</p>}
      {now.length > 0 && (<section className="wnsec"><h2>Do now</h2><p className="hint">A referral ask is out so you apply directly, a deadline has come, someone replied, or a follow-up is due.</p><ul className="wnlist">{now.map((r) => <Row key={r.id} r={r} />)}</ul></section>)}
      {soon.length > 0 && (<section className="wnsec"><h2>Soon</h2><p className="hint">Drafts going stale, asks not sent yet, folders still being prepared, and referrals the sweep will close.</p><ul className="wnlist">{soon.map((r) => <Row key={r.id} r={r} />)}</ul></section>)}
    </>
  );
}
