import { moment as obsidianMoment } from "obsidian";

/*
 * Obsidian ships Moment.js at runtime. Apollo describes the parts it uses here, so type checking
 * never depends on the `moment` package's own types being installed (Obsidian's plugin scanner
 * doesn't have them).
 */
export type UnitOfTime =
  | "year" | "years" | "month" | "months" | "week" | "weeks" | "isoWeek"
  | "day" | "days" | "hour" | "hours" | "minute" | "minutes" | "second" | "seconds";

export type MomentInput = Moment | Date | string | number | number[] | null | undefined;

export interface Moment {
  format(format?: string): string;
  clone(): Moment;
  add(amount: number, unit: UnitOfTime): Moment;
  subtract(amount: number, unit: UnitOfTime): Moment;
  startOf(unit: UnitOfTime): Moment;
  endOf(unit: UnitOfTime): Moment;
  isoWeekday(): number;
  isoWeekday(day: number): Moment;
  isAfter(other?: MomentInput, unit?: UnitOfTime): boolean;
  isBefore(other?: MomentInput, unit?: UnitOfTime): boolean;
  isSame(other?: MomentInput, unit?: UnitOfTime): boolean;
  date(): number;
  date(day: number): Moment;
  year(): number;
  daysInMonth(): number;
  toISOString(): string;
}

export type MomentFn = (input?: MomentInput, format?: string, strict?: boolean) => Moment;

/** Obsidian's bundled Moment.js, typed with the interface above. */
export const moment = obsidianMoment as unknown as MomentFn;
