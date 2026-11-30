/** Days in the user's timezone as instants (shared by career, books and the Kuṇḍalī). */

/** Minutes the zone is ahead of UTC at an instant. */
function offsetMin(tz: string, at: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(at))
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  return Math.round((asUtc - at) / 60_000);
}

/** Local midnight of a YYYY-MM-DD in a timezone. */
export function dayStart(tz: string, day: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - offsetMin(tz, guess) * 60_000;
  t = guess - offsetMin(tz, t) * 60_000;
  return new Date(t);
}

/** [start, end) of a day in a timezone. */
export function dayRange(tz: string, day: string): { start: Date; end: Date } {
  const start = dayStart(tz, day);
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return { start, end: dayStart(tz, next) };
}
