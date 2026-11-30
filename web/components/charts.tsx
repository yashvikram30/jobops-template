/** Small charts for the Analytics page. Server components: no state, no script, so the page is just markup. */
import type { ReactNode } from "react";
import { areaPath, calendarLayout, heatLevel, labelIndexes, linePath, movingAverage, scale, ticks } from "@/lib/chartmath";

export type BarRow = { label: string; value: number; display?: string; note?: string; thin?: boolean; tone?: "ink" | "ok" | "pen" };

/** Rows of a label, a bar and a figure. A thin sample is hatched, so it is read as a hint and not as a result. */
export function BarRows({ rows, max, empty = "Nothing yet." }: { rows: BarRow[]; max?: number; empty?: string }) {
  if (!rows.length) return <p className="quiet">{empty}</p>;
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.label}>
          <span className="bl">{r.label}</span>
          <span className="bt" aria-hidden><i className={`${r.tone ?? "ink"} ${r.thin ? "thin" : ""}`} style={{ width: `${Math.max(r.value > 0 ? 1.5 : 0, Math.min(100, (r.value / top) * 100))}%` }} /></span>
          <span className="bv">{r.display ?? r.value}{r.note && <small>{r.note}</small>}</span>
        </li>
      ))}
    </ul>
  );
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const label = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

type Day = { d: string; A: number; B: number; C: number; D: number; total: number };
type Key = { k: "A" | "B" | "C" | "D"; cls: string; name: string };
const GRADE_KEYS: Key[] = [{ k: "A", cls: "bar-A", name: "A" }, { k: "B", cls: "bar-B", name: "B" }, { k: "C", cls: "bar-C", name: "C and D" }];

/** Per-day counts stacked by grade: A at the base in teal, B in ink, C and D in the quiet rule colour. */
export function StackChart({ days, what }: { days: (Pick<Day, "d" | "A" | "B" | "C" | "D">)[]; what: string }) {
  const W = 720, H = 150, padL = 26, padB = 20, padT = 8;
  const n = days.length;
  const tot = (d: Pick<Day, "A" | "B" | "C" | "D">) => d.A + d.B + d.C + d.D;
  const dataTop = Math.max(0, ...days.map(tot));
  const tk = ticks(dataTop, 3);
  const top = tk[tk.length - 1];
  const bw = (W - padL) / Math.max(1, n);
  const y = scale([0, top], [H - padB, padT]);
  const total = days.reduce((s, d) => s + tot(d), 0);
  const best = days.reduce((b, d) => (tot(d) > tot(b) ? d : b), days[0] ?? { d: "", A: 0, B: 0, C: 0, D: 0 });
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${what} over ${n} days: ${total} in all, the most on ${best.d ? label(best.d) : "no day"} with ${tot(best)}.`}>
        {tk.map((t) => (<g key={t}><line x1={padL} x2={W} y1={y(t)} y2={y(t)} className="grid" /><text x={padL - 6} y={y(t) + 3.5} textAnchor="end" className="axis">{t}</text></g>))}
        {days.map((d, i) => {
          let acc = 0;
          return (
            <g key={d.d}>
              <title>{`${label(d.d)}: ${tot(d)}`}</title>
              {GRADE_KEYS.map((g) => {
                const v = g.k === "C" ? d.C + d.D : d[g.k]; if (!v) return null;
                const y0 = y(acc), y1 = y(acc + v); acc += v;
                return <rect key={g.k} x={padL + i * bw + 1} width={Math.max(1, bw - 2)} y={y1} height={y0 - y1} className={g.cls} />;
              })}
              {labelIndexes(n, 7).includes(i) && <text x={padL + i * bw} y={H - 4} className="axis">{label(d.d)}</text>}
            </g>
          );
        })}
      </svg>
      <figcaption>{GRADE_KEYS.map((g) => <span key={g.k} className="key"><i className={g.cls} />{g.name}</span>)}</figcaption>
    </figure>
  );
}

/** A running total as an area under a line, with a 7-day trailing average of the daily change drawn over it as a second line. */
export function CumulativeChart({ points }: { points: { d: string; v: number }[] }) {
  const W = 720, H = 170, padL = 30, padB = 20, padT = 10, padR = 40;
  const n = points.length;
  if (!n) return <p className="quiet">No sends yet.</p>;
  const tk = ticks(Math.max(...points.map((p) => p.v)), 4);
  const top = tk[tk.length - 1];
  const x = scale([0, Math.max(1, n - 1)], [padL, W - padR]);
  const y = scale([0, top], [H - padB, padT]);
  const pts = points.map((p, i): [number, number] => [x(i), y(p.v)]);
  const last = points[n - 1];
  const daily = points.map((p, i) => (i ? p.v - points[i - 1].v : p.v));
  const avg = movingAverage(daily, 7);
  const yAvg = scale([0, Math.max(1, ...avg)], [H - padB, padT + 30]);
  const avgPts = avg.map((v, i): [number, number] => [x(i), yAvg(v)]);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Running total of applications over ${n} days, now ${last.v}. The line over it is the 7-day average of sends per day.`}>
        {tk.map((t) => (<g key={t}><line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} className="grid" /><text x={padL - 6} y={y(t) + 3.5} textAnchor="end" className="axis">{t}</text></g>))}
        <path d={areaPath(pts, H - padB)} className="area" />
        <path d={linePath(pts)} className="line" fill="none" />
        <path d={linePath(avgPts)} className="line2" fill="none" />
        <circle cx={pts[n - 1][0]} cy={pts[n - 1][1]} r="3.5" className="dot" />
        <text x={pts[n - 1][0] + 8} y={pts[n - 1][1] + 4} className="endlabel">{last.v}</text>
        {labelIndexes(n, 7).map((i) => <text key={i} x={x(i)} y={H - 4} className="axis">{label(points[i].d)}</text>)}
      </svg>
      <figcaption><span className="key"><i className="line-key" />Total sent</span><span className="key"><i className="line2-key" />7-day average per day</span></figcaption>
    </figure>
  );
}

/** Sent and answered side by side, one pair of columns per week. */
export function WeekColumns({ weeks }: { weeks: { w: string; sends: number; heard: number }[] }) {
  const W = 720, H = 160, padL = 26, padB = 22, padT = 10;
  const n = weeks.length;
  const tk = ticks(Math.max(0, ...weeks.map((w) => w.sends)), 4);
  const top = tk[tk.length - 1];
  const slot = (W - padL) / Math.max(1, n);
  const bw = Math.min(26, (slot - 10) / 2);
  const y = scale([0, top], [H - padB, padT]);
  const sent = weeks.reduce((s, w) => s + w.sends, 0), got = weeks.reduce((s, w) => s + w.heard, 0);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Sent and answered per week over ${n} weeks: ${sent} sent, ${got} answered.`}>
        {tk.map((t) => (<g key={t}><line x1={padL} x2={W} y1={y(t)} y2={y(t)} className="grid" /><text x={padL - 6} y={y(t) + 3.5} textAnchor="end" className="axis">{t}</text></g>))}
        {weeks.map((w, i) => {
          const cx = padL + slot * i + slot / 2;
          return (
            <g key={w.w}>
              <title>{`Week of ${label(w.w)}: ${w.sends} sent, ${w.heard} answered`}</title>
              <rect x={cx - bw - 1} width={bw} y={y(w.sends)} height={Math.max(0, y(0) - y(w.sends))} className="bar-B" />
              <rect x={cx + 1} width={bw} y={y(w.heard)} height={Math.max(0, y(0) - y(w.heard))} className="bar-A" />
              {w.sends > 0 && <text x={cx - bw / 2 - 1} y={y(w.sends) - 4} textAnchor="middle" className="valuelabel">{w.sends}</text>}
              <text x={cx} y={H - 5} textAnchor="middle" className="axis">{label(w.w)}</text>
            </g>
          );
        })}
      </svg>
      <figcaption><span className="key"><i className="bar-B" />Sent</span><span className="key"><i className="bar-A" />Answered</span></figcaption>
    </figure>
  );
}

/** A calendar of activity: one column per week, Monday on top, darker means busier. */
export function HeatCalendar({ days }: { days: { d: string; v: number }[] }) {
  const { cells, cols } = calendarLayout(days);
  if (!cells.length) return <p className="quiet">No activity yet.</p>;
  const max = Math.max(...cells.map((c) => c.v));
  const size = 14, gap = 3, padL = 36, padT = 16;
  const W = padL + cols * (size + gap) + 26, H = padT + 7 * (size + gap);
  const month = (c: { d: string; col: number }) => label(c.d).split(" ")[0];
  const marks = cells.filter((c, i) => c.row === 0 && (i === 0 || month(cells[i - 7 >= 0 ? i - 7 : 0]) !== month(c)));
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Daily activity over ${days.length} days: the busiest day had ${max}.`} style={{ maxWidth: W * 1.5 }}>
        {["Mon", "Wed", "Fri"].map((t, i) => <text key={t} x={padL - 6} y={padT + i * 2 * (size + gap) + size - 3} textAnchor="end" className="axis">{t}</text>)}
        {marks.map((c) => <text key={c.d} x={padL + c.col * (size + gap)} y={11} className="axis">{month(c)}</text>)}
        {cells.map((c) => (
          <rect key={c.d} x={padL + c.col * (size + gap)} y={padT + c.row * (size + gap)} width={size} height={size} rx="2" className={`heat h${heatLevel(c.v, max)}`}><title>{`${label(c.d)}: ${c.v}`}</title></rect>
        ))}
      </svg>
      <figcaption>Fewer<span className="key scale"><i className="heat h0" /><i className="heat h1" /><i className="heat h2" /><i className="heat h3" /><i className="heat h4" /></span>More</figcaption>
    </figure>
  );
}

/** Framing against channel: each cell is answered of sent, shaded by how often they answer. Hatched means a thin sample. */
export function Matrix({ frames, chans, cells }: { frames: string[]; chans: string[]; cells: { f: string; c: string; n: number; heard: number }[][] }) {
  return (
    <div className="matrix" role="table" aria-label="Answers by framing and channel" style={{ gridTemplateColumns: `minmax(7rem, 9rem) repeat(${chans.length}, minmax(0, 1fr))` }}>
      <span role="columnheader" />
      {chans.map((c) => <span key={c} role="columnheader" className="mh">{c}</span>)}
      {cells.map((row, i) => (
        <MatrixRow key={frames[i]} frame={frames[i]} row={row} />
      ))}
    </div>
  );
}
function MatrixRow({ frame, row }: { frame: string; row: { c: string; n: number; heard: number }[] }) {
  return (
    <>
      <span role="rowheader" className="mh left">{frame}</span>
      {row.map((c) => {
        const rate = c.n ? c.heard / c.n : 0;
        const lvl = c.n === 0 ? 0 : heatLevel(rate, 0.6) || 1;
        return <span key={c.c} role="cell" className={`mc h${lvl} ${c.n > 0 && c.n < 10 ? "thin" : ""}`} title={`${frame} by ${c.c}: ${c.heard} of ${c.n} answered`}>{c.n ? <><b>{c.heard}</b> of {c.n}</> : <span className="none">none</span>}</span>;
      })}
    </>
  );
}

/** One tiny line per scout: how many rows it scanned on each run. */
export function Sparks({ rows }: { rows: { name: string; series: { d: string; v: number }[] }[] }) {
  return (
    <ul className="sparks">
      {rows.map((r) => {
        const W = 120, H = 28, vs = r.series.map((p) => p.v);
        const hi = Math.max(1, ...vs), lo = Math.min(...vs);
        const x = scale([0, Math.max(1, vs.length - 1)], [2, W - 2]);
        const y = scale([lo === hi ? 0 : lo, hi], [H - 3, 3]);
        const pts = vs.map((v, i): [number, number] => [x(i), y(v)]);
        const last = vs[vs.length - 1] ?? 0;
        return (
          <li key={r.name}>
            <span className="bl">{r.name}</span>
            <svg viewBox={`0 0 ${W} ${H}`} className="spark" role="img" aria-label={`${r.name} rows per run, latest ${last}`}><path d={linePath(pts)} className="line" fill="none" />{pts.length > 0 && <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2.5" className="dot" />}</svg>
            <span className="bv">{last.toLocaleString("en-IN")}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** A lead pile as one segmented rule: still open, worked, passed. */
export function Segments({ rows }: { rows: { label: string; open: number; done: number; passed: number }[] }) {
  return (
    <ul className="segs">
      {rows.map((r) => {
        const t = r.open + r.done + r.passed || 1;
        return (
          <li key={r.label}>
            <span className="bl">{r.label}</span>
            <span className="bt seg" aria-hidden>
              <i className="s-done" style={{ width: `${(r.done / t) * 100}%` }} /><i className="s-open" style={{ width: `${(r.open / t) * 100}%` }} /><i className="s-pass" style={{ width: `${(r.passed / t) * 100}%` }} />
            </span>
            <span className="bv">{r.done} worked, {r.open} open, {r.passed} passed</span>
          </li>
        );
      })}
    </ul>
  );
}

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className="rep"><h2>{title}</h2>{hint && <p className="hint">{hint}</p>}{children}</section>;
}
