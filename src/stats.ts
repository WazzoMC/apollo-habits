import { moment } from "obsidian";
import type { Moment } from "moment";
import { ApolloData, DATE, Habit, LogValue } from "./types";

export type DayState = "future" | "before" | "off" | "done" | "open" | "miss" | "logged" | "empty";

export const key = (d: Moment) => d.format(DATE);
export const day = (k: string) => moment(k, DATE);

export const scheduled = (h: Habit, d: Moment) => !h.days.length || h.days.includes(d.isoWeekday());
/** Habits that can be done or missed (tick boxes, or numbers with a goal). */
export const counts = (h: Habit) => h.type === "check" || (h.goal !== null && h.goal !== undefined);

export function value(data: ApolloData, k: string, h: Habit): LogValue | undefined {
  return data.log[k]?.[h.id];
}

export function isDone(data: ApolloData, k: string, h: Habit): boolean {
  const v = value(data, k, h);
  if (h.type === "check") return v === true;
  if (typeof v !== "number") return false;
  if (h.goal === null || h.goal === undefined) return true;
  return h.goalDir === "atMost" ? v <= h.goal : v >= h.goal;
}

export function minimumHabits(data: ApolloData): Habit[] {
  const c = data.habits.filter(counts);
  const m = c.filter((h) => h.minimum);
  return m.length ? m : c;
}

export const minFor = (data: ApolloData, d: Moment) => minimumHabits(data).filter((h) => scheduled(h, d));

export function habitState(data: ApolloData, h: Habit, d: Moment, today: Moment): DayState {
  if (d.isAfter(today, "day")) return "future";
  const k = key(d);
  if (!counts(h)) return typeof value(data, k, h) === "number" ? "logged" : "empty";
  if (k < data.startDate) return isDone(data, k, h) ? "done" : "before";
  if (!scheduled(h, d)) return isDone(data, k, h) ? "done" : "off";
  if (isDone(data, k, h)) return "done";
  return d.isSame(today, "day") ? "open" : "miss";
}

export function minState(data: ApolloData, d: Moment, today: Moment): DayState {
  if (d.isAfter(today, "day")) return "future";
  const k = key(d);
  const list = minFor(data, d);
  if (!list.length) return "off";
  if (list.every((h) => isDone(data, k, h))) return "done";
  if (k < data.startDate) return "before";
  return d.isSame(today, "day") ? "open" : "miss";
}

export const minProgress = (data: ApolloData, d: Moment) => {
  const list = minFor(data, d);
  return { done: list.filter((h) => isDone(data, key(d), h)).length, total: list.length };
};

type StateFn = (d: Moment) => DayState;

/** Current streak: today counts once done, an open today doesn't break it, off days are skipped. */
export function streak(st: StateFn, today: Moment): number {
  let n = 0;
  const d = today.clone();
  for (let i = 0; i < 3660; i++, d.subtract(1, "day")) {
    const s = st(d);
    if (s === "done") n++;
    else if (s === "open" || s === "off") continue;
    else break;
  }
  return n;
}

export function bestStreak(st: StateFn, from: Moment, today: Moment): number {
  let best = 0, run = 0;
  for (const d = from.clone(); !d.isAfter(today, "day"); d.add(1, "day")) {
    const s = st(d);
    if (s === "done") best = Math.max(best, ++run);
    else if (s === "miss" || s === "before") run = 0;
  }
  return best;
}

/** Share of expected days done. An open today and off days don't count. null = nothing to count yet. */
export function rate(st: StateFn, from: Moment, to: Moment): number | null {
  let yes = 0, all = 0;
  for (const d = from.clone(); !d.isAfter(to, "day"); d.add(1, "day")) {
    const s = st(d);
    if (s === "done") { yes++; all++; } else if (s === "miss") all++;
  }
  return all ? yes / all : null;
}

export const pct = (r: number | null) => (r === null ? "—" : Math.round(r * 100) + "%");

/** First day with any data, or the start date, whichever is earlier. */
export function firstDay(data: ApolloData): Moment {
  let first = data.startDate;
  for (const k of Object.keys(data.log)) if (k < first && Object.keys(data.log[k]).length) first = k;
  return day(first);
}

export function series(data: ApolloData, h: Habit, to: Moment, n: number): { k: string; v: number | null }[] {
  const out: { k: string; v: number | null }[] = [];
  const d = to.clone().subtract(n - 1, "day");
  for (let i = 0; i < n; i++, d.add(1, "day")) {
    const v = value(data, key(d), h);
    out.push({ k: key(d), v: typeof v === "number" ? v : null });
  }
  return out;
}

export function average(vals: (number | null)[]): number | null {
  const v = vals.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Best and worst weekday for the Minimum Day over the last `days` days (needs 2+ samples per weekday). */
export function weekdayInsight(data: ApolloData, today: Moment, days = 70) {
  const tally: Record<number, { yes: number; all: number }> = {};
  const d = today.clone().subtract(days, "day");
  for (; d.isBefore(today, "day"); d.add(1, "day")) {
    const s = minState(data, d, today);
    if (s !== "done" && s !== "miss") continue;
    const w = d.isoWeekday();
    tally[w] = tally[w] || { yes: 0, all: 0 };
    tally[w].all++;
    if (s === "done") tally[w].yes++;
  }
  const rows = Object.entries(tally).filter(([, t]) => t.all >= 2).map(([w, t]) => ({ w: +w, r: t.yes / t.all }));
  if (rows.length < 3) return null;
  rows.sort((a, b) => b.r - a.r);
  const best = rows[0], worst = rows[rows.length - 1];
  if (best.r === worst.r) return null;
  const name = (w: number) => moment().isoWeekday(w).format("dddd");
  return { best: name(best.w), bestRate: best.r, worst: name(worst.w), worstRate: worst.r };
}

export function goalText(h: Habit): string {
  if (h.type === "check") return "";
  const u = h.unit ? " " + h.unit : "";
  if (h.goal === null || h.goal === undefined) return h.min !== undefined && h.max !== undefined ? `${h.min}–${h.max}${u}` : "";
  return (h.goalDir === "atMost" ? "≤ " : "≥ ") + h.goal + u;
}

export function daysText(h: Habit): string {
  if (!h.days.length || h.days.length === 7) return "every day";
  const d = [...h.days].sort();
  if (d.join() === "1,2,3,4,5") return "weekdays";
  if (d.join() === "6,7") return "weekends";
  return d.map((w) => moment().isoWeekday(w).format("dd")).join(" ");
}
