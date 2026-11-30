/**
 * Chart math for the Analytics page: scales, ticks, paths and the calendar layout. Pure and free of React, so the
 * numbers behind every graph are tested (node --test web/lib/chartmath.test.ts) instead of eyeballed.
 * Only erasable TypeScript here (no enums), so Node can run it directly.
 */

/** The smallest "nice" number (1, 2, 5 or 10 times a power of ten) that is at least v. Never less than 1. */
export function niceMax(v: number): number {
  if (!Number.isFinite(v) || v <= 1) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

/**
 * Round, whole-number ticks from 0 up to the first multiple of the step that covers `max`. The step is 1, 2, 5 or 10 times
 * a power of ten (so 0, 5, 10, 15, 20 and never 0, 7, 13, 20), and there are about `count` of them.
 */
export function ticks(max: number, count = 4): number[] {
  const m = Number.isFinite(max) && max > 0 ? max : 1;
  const raw = m / Math.max(1, count);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((x) => x * pow).find((x) => x >= raw) ?? 10 * pow);
  const top = Math.ceil(m / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top; v += step) out.push(v);
  return out;
}

/** A linear scale. An empty domain (both ends equal) maps everything to the middle of the range, never NaN. */
export function scale(domain: [number, number], range: [number, number]): (v: number) => number {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  if (d0 === d1) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
}

const f = (n: number) => String(Math.round(n * 100) / 100);

export function linePath(points: [number, number][]): string {
  return points.map(([x, y], i) => `${i ? "L" : "M"}${f(x)} ${f(y)}`).join(" ");
}

/** The area under a line, closed down to `baseY`. Empty for no points. */
export function areaPath(points: [number, number][], baseY: number): string {
  if (!points.length) return "";
  const first = points[0], last = points[points.length - 1];
  return `${linePath(points)} L${f(last[0])} ${f(baseY)} L${f(first[0])} ${f(baseY)} Z`;
}

/** 0 for nothing, otherwise 1 to 4 by how close v is to max. Anything above zero is at least 1, so a quiet day is still visible. */
export function heatLevel(v: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (!(v > 0) || !(max > 0)) return 0;
  const r = v / max;
  return r > 0.75 ? 4 : r > 0.5 ? 3 : r > 0.25 ? 2 : 1;
}

/** Monday is 0 and Sunday is 6, for an ISO date. */
export function weekdayMon0(iso: string): number {
  return (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export type CalCell = { d: string; v: number; col: number; row: number };

/**
 * Lay days out like a contribution calendar: one column per week, one row per weekday, Monday on top. The first
 * column may start part-way down. Days must be in ascending order.
 */
export function calendarLayout(days: { d: string; v: number }[]): { cells: CalCell[]; cols: number } {
  if (!days.length) return { cells: [], cols: 0 };
  const lead = weekdayMon0(days[0].d);
  const cells = days.map((x, i) => ({ d: x.d, v: x.v, col: Math.floor((i + lead) / 7), row: (i + lead) % 7 }));
  return { cells, cols: cells[cells.length - 1].col + 1 };
}

/** A trailing average. The first values use as many points as exist, so the line starts at the data instead of at zero. */
export function movingAverage(values: number[], window: number): number[] {
  const w = Math.max(1, Math.floor(window));
  return values.map((_, i) => {
    const from = Math.max(0, i - w + 1);
    const slice = values.slice(from, i + 1);
    return slice.reduce((s, v) => s + v, 0) / slice.length;
  });
}

/** Where to put x-axis labels: every `every`-th index, always including the first. */
export function labelIndexes(n: number, every: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i += Math.max(1, every)) out.push(i);
  return out;
}
