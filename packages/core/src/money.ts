import { addDays } from "./punya.js";

/** Days in a YYYY-MM month. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export interface Allowance {
  /** paise the user may spend today */
  allowance: number;
  spentToday: number;
  left: number;
  /** flexible budget left for the month after today's spending */
  monthLeft: number;
  /** the day the flexible budget runs out at the month's pace so far, or null if it lasts */
  runsOutOn: string | null;
}

/**
 * Today's allowance: what's left of the month's flexible budget before
 * today, spread evenly over the days left (today included). Overspending
 * today lowers every later day's allowance.
 */
export function allowance(args: {
  today: string;
  flexBudget: number;
  spentBeforeToday: number;
  spentToday: number;
}): Allowance {
  const month = args.today.slice(0, 7);
  const dim = daysInMonth(month);
  const dayOfMonth = Number(args.today.slice(8, 10));
  const daysLeft = dim - dayOfMonth + 1;
  const pool = Math.max(0, args.flexBudget - args.spentBeforeToday);
  const allow = Math.floor(pool / daysLeft);
  const monthLeft = args.flexBudget - args.spentBeforeToday - args.spentToday;
  const spent = args.spentBeforeToday + args.spentToday;
  const pace = spent / dayOfMonth;
  let runsOutOn: string | null = null;
  if (pace > 0 && monthLeft < pace * (dim - dayOfMonth)) {
    const more = Math.max(0, Math.floor(monthLeft / pace));
    runsOutOn = addDays(args.today, more);
  }
  return {
    allowance: allow,
    spentToday: args.spentToday,
    left: allow - args.spentToday,
    monthLeft,
    runsOutOn,
  };
}

/** "₹1,234" from paise (whole rupees, Indian grouping). */
export function rupees(paise: number): string {
  const r = Math.round(paise / 100);
  return `${r < 0 ? "−" : ""}₹${Math.abs(r).toLocaleString("en-IN")}`;
}
