/** Days, months and times as the pages show them. Days are YYYY-MM-DD in the user's timezone. */
export { rupees } from "@sarathi/core";

const at = (day: string) => new Date(`${day}T12:00:00Z`);

/** "Mon 30 Nov" (with the year when it isn't this year's). */
export function dayLabel(day: string, thisYear = new Date().getFullYear()): string {
  const d = at(day);
  const opts: Intl.DateTimeFormatOptions = {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  };
  if (d.getUTCFullYear() !== thisYear) opts.year = "numeric";
  return new Intl.DateTimeFormat("en-GB", opts).format(d);
}

/** "30 Nov" */
export function shortDay(day: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(at(day));
}

/** "November 2026" from YYYY-MM. */
export function monthLabel(month: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(at(`${month}-15`));
}

/** "18:42" or "Tue 18:42" or "24 Nov, 18:42" for a timestamp. */
export function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return time;
  if (now.getTime() - d.getTime() < 6 * 86_400_000)
    return `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}

/** YYYY-MM-DD plus n days. */
export function addDays(day: string, n: number): string {
  const d = at(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "1 expense" / "3 expenses" */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
}

export const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
