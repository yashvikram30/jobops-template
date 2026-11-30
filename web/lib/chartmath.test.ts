import test from "node:test";
import assert from "node:assert/strict";
import { niceMax, ticks, scale, linePath, areaPath, heatLevel, weekdayMon0, calendarLayout, movingAverage, labelIndexes } from "./chartmath.ts";

test("niceMax rounds up to 1, 2, 5 or 10 times a power of ten and never goes below 1", () => {
  const cases: [number, number][] = [[0, 1], [-5, 1], [0.4, 1], [1, 1], [1.1, 2], [2, 2], [3, 5], [5, 5], [6, 10], [10, 10], [11, 20], [17, 20], [38, 50], [62, 100], [101, 200], [326, 500], [8119, 10000]];
  for (const [v, want] of cases) assert.equal(niceMax(v), want, `niceMax(${v})`);
  for (const bad of [NaN, Infinity, -Infinity]) assert.equal(niceMax(bad), 1);
  for (let v = 1; v < 5000; v += 7) { const m = niceMax(v); assert.ok(m >= v && m <= v * 2.5, `niceMax(${v}) = ${m} is the tight bound (the 2 to 5 jump is at most 2.5x)`); }
});

test("ticks start at 0, ascend by one round step, cover the max, and stay whole numbers", () => {
  const NICE = new Set([1, 2, 5]);
  for (const max of [0, 1, 3, 9, 17, 38, 50, 62, 108, 326, 10000, 8119]) {
    const t = ticks(max);
    assert.equal(t[0], 0);
    assert.ok(t.length >= 2, `${max}: at least two ticks`);
    assert.ok(t[t.length - 1] >= max, `${max}: the top tick covers the data`);
    const step = t[1] - t[0];
    for (let i = 1; i < t.length; i++) assert.equal(t[i] - t[i - 1], step, `${max}: even steps`);
    assert.ok(t.every((x) => Number.isInteger(x)), `whole ticks for ${max}`);
    assert.ok(max === 0 || t[t.length - 1] - max < step, `${max}: no wasted extra step (an empty chart shows 0 to 1)`);
    const lead = step / 10 ** Math.floor(Math.log10(step));
    assert.ok(NICE.has(lead) || lead === 10, `${max}: step ${step} is 1, 2 or 5 times a power of ten`);
    assert.ok(t.length <= 7, `${max}: not a cluttered axis`);
  }
  assert.deepEqual(ticks(1), [0, 1]);
  assert.deepEqual(ticks(0), [0, 1]);
  assert.deepEqual(ticks(17, 4), [0, 5, 10, 15, 20]);
  assert.deepEqual(ticks(38, 4), [0, 10, 20, 30, 40]);
  assert.deepEqual(ticks(108, 4), [0, 50, 100, 150]);
  assert.deepEqual(ticks(NaN), [0, 1]);
});

test("scale maps ends to ends, is linear, can flip for a y axis, and never returns NaN for an empty domain", () => {
  const x = scale([0, 10], [0, 100]);
  assert.deepEqual([x(0), x(5), x(10), x(20)], [0, 50, 100, 200]);
  const y = scale([0, 50], [150, 10]);
  assert.deepEqual([y(0), y(50), y(25)], [150, 10, 80]);
  const flat = scale([3, 3], [0, 10]);
  assert.equal(flat(3), 5);
  assert.equal(flat(99), 5);
  assert.ok(!Number.isNaN(scale([0, 0], [0, 0])(1)));
});

test("linePath and areaPath build valid, closed paths and handle one point and none", () => {
  assert.equal(linePath([]), "");
  assert.equal(linePath([[1, 2]]), "M1 2");
  assert.equal(linePath([[0, 10], [5, 4.123456], [10, 0]]), "M0 10 L5 4.12 L10 0");
  assert.equal(areaPath([], 100), "");
  assert.equal(areaPath([[0, 50], [10, 20]], 100), "M0 50 L10 20 L10 100 L0 100 Z");
  assert.match(areaPath([[3, 3]], 9), /Z$/);
});

test("heatLevel: zero is zero, anything positive shows, the busiest day is 4", () => {
  assert.deepEqual([0, -3, NaN].map((v) => heatLevel(v, 10)), [0, 0, 0]);
  assert.equal(heatLevel(5, 0), 0);
  assert.equal(heatLevel(1, 62), 1, "one lead on a 62 day is still visible");
  assert.deepEqual([1, 3, 5, 8, 10].map((v) => heatLevel(v, 10)), [1, 2, 2, 4, 4]);
  assert.equal(heatLevel(10, 10), 4);
  assert.deepEqual([2.5, 2.6, 5, 5.1, 7.5, 7.6].map((v) => heatLevel(v, 10)), [1, 2, 2, 3, 3, 4]);
});

test("weekdayMon0: Monday is 0 and Sunday is 6", () => {
  assert.equal(weekdayMon0("2026-11-02"), 0);
  assert.equal(weekdayMon0("2026-11-07"), 5);
  assert.equal(weekdayMon0("2026-11-08"), 6);
  assert.equal(weekdayMon0("2024-02-29"), 3, "a leap day is a Thursday");
});

test("calendarLayout: a column per week with Monday on top, and the first column may start part-way down", () => {
  const days = Array.from({ length: 10 }, (_, i) => ({ d: new Date(Date.UTC(2026, 10, 4 + i)).toISOString().slice(0, 10), v: i }));   // Wed 4 Nov .. Fri 13 Nov
  const { cells, cols } = calendarLayout(days);
  assert.equal(cols, 2);
  assert.deepEqual([cells[0].col, cells[0].row], [0, 2], "Wednesday starts on row 2");
  assert.deepEqual([cells[4].col, cells[4].row], [0, 6], "Sunday 8 Nov closes the first week");
  assert.deepEqual([cells[5].col, cells[5].row], [1, 0], "Monday 9 Nov opens the second");
  assert.equal(new Set(cells.map((c) => `${c.col}:${c.row}`)).size, cells.length, "no two days share a cell");
  assert.deepEqual(calendarLayout([]), { cells: [], cols: 0 });
  assert.deepEqual(calendarLayout([{ d: "2026-11-02", v: 1 }]).cells[0], { d: "2026-11-02", v: 1, col: 0, row: 0 });
});

test("calendarLayout over a real 70 day span has at most 11 columns", () => {
  const days = Array.from({ length: 70 }, (_, i) => ({ d: new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10), v: 1 }));
  const { cols, cells } = calendarLayout(days);
  assert.ok(cols >= 10 && cols <= 11);
  assert.ok(cells.every((c) => c.row >= 0 && c.row <= 6));
});

test("movingAverage: a trailing window that starts at the data, and a window of 1 changes nothing", () => {
  assert.deepEqual(movingAverage([1, 2, 3, 4], 1), [1, 2, 3, 4]);
  assert.deepEqual(movingAverage([2, 4, 6, 8], 2), [2, 3, 5, 7]);
  assert.deepEqual(movingAverage([], 7), []);
  assert.deepEqual(movingAverage([5], 7), [5]);
  assert.deepEqual(movingAverage([0, 0, 7], 0), [0, 0, 7], "a zero window is treated as 1");
});

test("labelIndexes always includes the first point and steps by the interval", () => {
  assert.deepEqual(labelIndexes(15, 7), [0, 7, 14]);
  assert.deepEqual(labelIndexes(1, 7), [0]);
  assert.deepEqual(labelIndexes(0, 7), []);
  assert.deepEqual(labelIndexes(3, 0), [0, 1, 2]);
});
