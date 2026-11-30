import { getAnalytics } from "@/lib/jobops";
import { BarRows, CumulativeChart, HeatCalendar, Matrix, Section, Segments, Sparks, StackChart, WeekColumns, type BarRow } from "@/components/charts";

export const dynamic = "force-dynamic";

const pct = (r: number) => `${Math.round(r * 100)}%`;
const group = (rows: { k: string; n: number; heard: number; rate: number; thin: boolean }[]): BarRow[] =>
  rows.filter((r) => r.n > 0).map((r) => ({ label: r.k, value: r.rate * 100, display: pct(r.rate), note: `${r.heard} of ${r.n}${r.thin ? ", small sample" : ""}`, thin: r.thin }));

export default async function Page() {
  const a = await getAnalytics();
  const k = a.kpi;
  const week = k.last7 - k.prev7;
  const days = (a.perDay as { d: string; A: number; B: number; C: number; D: number; total: number }[]).slice(-70);
  const scouts = (a.channels as { name: string; status: string; date: string; note: string }[]);
  return (
    <>
      <header className="pagehead"><h1>Analytics</h1><p className="count">as of {a.today}</p></header>
      <p className="lede">
        {k.applied} applications have gone out and {k.heard} got an answer ({pct(k.heardRate)}). A company that answers does it in a median of {k.medianDays} days, so silence after a week is a no.
        You sent {k.last7} in the last 7 days, {week === 0 ? "the same as" : week > 0 ? `${week} more than` : `${-week} fewer than`} the 7 days before. {k.drafted} drafts are waiting and {k.leadsOpen} leads are undecided.
      </p>
      {a.insights?.length > 0 && <ul className="facts">{(a.insights as string[]).map((t) => <li key={t}>{t}</li>)}</ul>}

      <Section title="What happened to everything we found" hint="Each step is a subset of the one above it.">
        <BarRows rows={(a.funnel as { k: string; v: number; note: string }[]).map((f) => ({ label: f.k, value: f.v, note: f.note }))} />
      </Section>

      <Section title="How the total has grown" hint="Applications sent, summed day by day. The thin line is the 7-day average of sends per day, so a burst and a lull both show.">
        <CumulativeChart points={(a.cumulative as { d: string; v: number }[]).slice(-70)} />
      </Section>

      <Section title="Sends per day" hint="The last 70 days. A at the base, then B, then C and D.">
        <StackChart days={days} what="Sends per day" />
      </Section>

      <Section title="Sent and answered, week by week" hint="Answers lag sends by a few days, so the most recent weeks look worse than they will end up.">
        <WeekColumns weeks={a.perWeek as { w: string; sends: number; heard: number }[]} />
      </Section>

      <Section title="How many leads arrive" hint="New leads found per day, by grade. This is the supply the sends come out of.">
        <StackChart days={(a.leadFlowGrade as { d: string; A: number; B: number; C: number; D: number }[]).slice(-70)} what="New leads per day" />
      </Section>

      <Section title="Your busiest days" hint="Everything that happened per day (sends, new leads, scout runs). Darker is busier.">
        <HeatCalendar days={(a.heat as { d: string; v: number }[]).slice(-70)} />
      </Section>

      <Section title="Who answers" hint="Share of sent applications that got any answer. Hatched bars are fewer than about 10 sends: read them as a hint.">
        <div className="three">
          <div><h3>By channel</h3><BarRows rows={group(a.byChannel)} max={100} /></div>
          <div><h3>By grade</h3><BarRows rows={group(a.byGrade)} max={100} /></div>
          <div><h3>By framing</h3><BarRows rows={group(a.byFraming)} max={100} /></div>
        </div>
      </Section>

      <Section title="Framing against channel" hint="Answered of sent for each pairing. Shading is how often they answer; hatched cells have fewer than 10 sends.">
        <Matrix frames={a.framesK as string[]} chans={a.chansK as string[]} cells={a.matrix as { f: string; c: string; n: number; heard: number }[][]} />
      </Section>

      <Section title="How fast they answer" hint={`${a.responseSample} answers measured.`}>
        <BarRows rows={(a.buckets as { k: string; v: number }[]).map((b) => ({ label: b.k, value: b.v }))} />
      </Section>

      <div className="two">
        <Section title="Drafts still waiting" hint="Days since each was drafted.">
          <BarRows rows={(a.draftedAge as { company: string; grade: string; age: number }[]).map((d) => ({ label: d.company, value: d.age, display: `${d.age} ${d.age === 1 ? "day" : "days"}`, tone: d.age >= 3 ? "pen" : "ink" }))} empty="Nothing is waiting." />
        </Section>
        <Section title="Leads by grade" hint="Where each grade ended up.">
          <Segments rows={(a.leadGrade as { k: string; open: number; done: number; passed: number }[]).filter((r) => r.open + r.done + r.passed > 0).map((r) => ({ label: r.k, open: r.open, done: r.done, passed: r.passed }))} />
        </Section>
      </div>

      <div className="two">
        <Section title="Referrals" hint={`${k.referrals} people tracked, ${k.refsFirst} jobs with a referral route first.`}>
          <BarRows rows={(a.refMix as { k: string; v: number }[]).map((r) => ({ label: r.k.replace("-", " "), value: r.v }))} />
        </Section>
        <Section title="Days of the week you send" hint="Counts of all sends.">
          <BarRows rows={(a.weekday as { k: string; v: number }[]).map((w) => ({ label: w.k, value: w.v }))} />
        </Section>
      </div>

      <Section title="Rows scanned per scout" hint="Rows each scriptable source read on its last 10 runs. A line that falls to nothing is a broken scrape; a flat line is a saturated source.">
        <Sparks rows={a.sourceSeries as { name: string; series: { d: string; v: number }[] }[]} />
      </Section>

      <Section title="Scouts" hint="The last run of each channel. A partial run is named, never hidden.">
        <ul className="scouts">
          {scouts.map((s) => (
            <li key={s.name}><span className={`sdot s-${s.status}`} aria-hidden /><b>{s.name}</b><span className="when">{s.status}, {s.date}</span><span className="snote">{s.note}</span></li>
          ))}
        </ul>
      </Section>
    </>
  );
}
