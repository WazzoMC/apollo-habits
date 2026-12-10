/*
 * Types for the parts of Moment.js that Apollo uses.
 * Obsidian ships Moment at runtime (`import { moment } from "obsidian"`); declaring the types here
 * keeps type checking working even where the `moment` package itself isn't installed.
 */
declare module "moment" {
  namespace moment {
    type unitOfTime =
      | "year" | "years" | "month" | "months" | "week" | "weeks" | "isoWeek"
      | "day" | "days" | "hour" | "hours" | "minute" | "minutes" | "second" | "seconds";
    type MomentInput = Moment | Date | string | number | number[] | null | undefined;
    interface Moment {
      format(format?: string): string;
      clone(): Moment;
      add(amount: number, unit: unitOfTime): Moment;
      subtract(amount: number, unit: unitOfTime): Moment;
      startOf(unit: unitOfTime): Moment;
      endOf(unit: unitOfTime): Moment;
      isoWeekday(): number;
      isoWeekday(day: number): Moment;
      isAfter(other?: MomentInput, unit?: unitOfTime): boolean;
      isBefore(other?: MomentInput, unit?: unitOfTime): boolean;
      isSame(other?: MomentInput, unit?: unitOfTime): boolean;
      date(): number;
      date(day: number): Moment;
      year(): number;
      daysInMonth(): number;
      toISOString(): string;
    }
  }
  function moment(input?: moment.MomentInput, format?: string, strict?: boolean): moment.Moment;
  export = moment;
}
