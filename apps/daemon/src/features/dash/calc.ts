/**
 * The dashboard's arithmetic, kept pure so it is tested without a database:
 * local days and hours, music skips and late nights, deep and shallow
 * screen time, agent work time per session, and plain-worded correlations.
 */

const HOUR = 3_600_000;
const MIN = 60_000;

// ---------- time in the user's timezone ----------

const offsetCache = new Map<string, number>();
const fmtCache = new Map<string, Intl.DateTimeFormat>();

/** The timezone's offset from UTC (ms) at a moment, cached per hour. */
export function tzOffset(tz: string, ms: number): number {
  const key = `${tz}|${Math.floor(ms / HOUR)}`;
  const hit = offsetCache.get(key);
  if (hit != null) return hit;
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const local = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  const off = local - Math.floor(ms / 1000) * 1000;
  if (offsetCache.size > 50_000) offsetCache.clear();
  offsetCache.set(key, off);
  return off;
}

/** YYYY-MM-DD and the hour (0–23) of a moment, in a timezone. */
export function localOf(tz: string, ms: number): { day: string; hour: number; minute: number } {
  const d = new Date(ms + tzOffset(tz, ms));
  return {
    day: d.toISOString().slice(0, 10),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

/** The UTC moment a local day begins. */
export function dayStart(tz: string, day: string): number {
  const guess = Date.parse(`${day}T00:00:00Z`);
  const a = guess - tzOffset(tz, guess);
  return guess - tzOffset(tz, a);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Every day from..to inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 1000; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Splits a span into minutes per local day and per local hour (a session
 * that crosses midnight counts on both days).
 */
export function spread(
  tz: string,
  startMs: number,
  endMs: number,
  onPart: (day: string, hour: number, minutes: number) => void,
) {
  let t = startMs;
  let guard = 0;
  while (t < endMs && guard++ < 24 * 60) {
    const off = tzOffset(tz, t);
    const local = t + off;
    const nextHour = Math.floor(local / HOUR) * HOUR + HOUR - off;
    const until = Math.min(endMs, nextHour);
    const l = localOf(tz, t);
    onPart(l.day, l.hour, (until - t) / MIN);
    t = until;
  }
}

export const round1 = (n: number) => Math.round(n * 10) / 10;

// ---------- music ----------

export interface Play {
  id: number;
  at: number;
  end: number;
  artist: string;
  title: string;
  listenedMs: number;
  lengthMs: number | null;
}

/** A skip: under half the track heard, and under 30 s when the length is unknown. */
export function isSkip(p: Pick<Play, "listenedMs" | "lengthMs">): boolean {
  if (p.lengthMs && p.lengthMs > 0) return p.listenedMs < p.lengthMs * 0.5;
  return p.listenedMs < 30_000;
}

/** Late night: from 23:00 to 04:59. */
export const isLate = (hour: number) => hour >= 23 || hour < 5;

// ---------- screen ----------

export interface Focus {
  id: number;
  at: number;
  end: number;
  app: string;
  title: string;
}

/** Editors, terminals and IDEs: where deep work happens. */
const WORK =
  /kitty|foot|alacritty|wezterm|ghostty|terminal|konsole|zed|code|codium|cursor|nvim|vim|emacs|jetbrains|idea|pycharm|webstorm|goland|rustrover|android-studio|studio|helix|sublime/i;
export const isWorkApp = (app: string) => WORK.test(app);

/** Deep work is a stretch of 25 minutes or more in work apps, broken by nothing longer than 3 minutes. */
export const DEEP_MIN = 25;
const BREAK_MS = 3 * MIN;

/**
 * The focus sessions that were deep work. Work-app sessions join one
 * stretch while the gap from the last one (idle, or any other app) is 3
 * minutes or less; a stretch of 25+ minutes in work apps is deep.
 */
export function deepIds(sessions: Focus[]): Set<number> {
  const work = sessions.filter((f) => isWorkApp(f.app)).sort((a, b) => a.at - b.at || a.id - b.id);
  const deep = new Set<number>();
  let stretch: Focus[] = [];
  let lastEnd = 0;
  const close = () => {
    const minutes = stretch.reduce((s, f) => s + (f.end - f.at), 0) / MIN;
    if (minutes >= DEEP_MIN) for (const f of stretch) deep.add(f.id);
    stretch = [];
  };
  for (const f of work) {
    if (stretch.length && f.at - lastEnd > BREAK_MS) close();
    stretch.push(f);
    lastEnd = Math.max(lastEnd, f.end);
  }
  close();
  return deep;
}

/** The short name for a project path ("/home/x/personal/sarathi" → "sarathi"). */
export function projectName(path: string | null | undefined, home = ""): string {
  if (!path) return "unknown";
  const p = path.replace(/\/+$/, "");
  if (home && p === home.replace(/\/+$/, "")) return "~";
  return p.split("/").pop() || p;
}

/** Which known project a window title names, if any (whole word, case-insensitive). */
export function projectOfTitle(title: string, projects: string[]): string | null {
  const t = title.toLowerCase();
  let best: string | null = null;
  for (const p of projects) {
    if (p.length < 3 || p === "~" || p === "unknown") continue;
    const re = new RegExp(
      `(^|[^a-z0-9_-])${p.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9_-])`,
    );
    if (re.test(t) && (!best || p.length > best.length)) best = p;
  }
  return best;
}

// ---------- agent work ----------

export interface AgentMsg {
  at: number;
  kind: string;
  session: string;
  project: string;
}

export interface AgentSession {
  id: string;
  project: string;
  start: number;
  end: number;
  prompts: number;
  replies: number;
  /** active minutes: gaps of 10 minutes or less between messages, plus a minute per burst */
  minutes: number;
  /** active minutes per local day */
  byDay: Record<string, number>;
}

const IDLE_MS = 10 * MIN;

/** Groups messages into sessions and counts the time someone was actually working in each. */
export function agentSessions(tz: string, msgs: AgentMsg[]): AgentSession[] {
  const by = new Map<string, AgentMsg[]>();
  for (const m of msgs) {
    const k = m.session || `${m.project}`;
    const l = by.get(k);
    if (l) l.push(m);
    else by.set(k, [m]);
  }
  const out: AgentSession[] = [];
  for (const [id, list] of by) {
    list.sort((a, b) => a.at - b.at);
    const s: AgentSession = {
      id,
      project: list[0]!.project,
      start: list[0]!.at,
      end: list.at(-1)!.at,
      prompts: 0,
      replies: 0,
      minutes: 0,
      byDay: {},
    };
    const add = (at: number, m: number) => {
      const d = localOf(tz, at).day;
      s.byDay[d] = (s.byDay[d] ?? 0) + m;
      s.minutes += m;
    };
    let prev: number | null = null;
    for (const m of list) {
      if (m.kind === "user") s.prompts++;
      else if (m.kind === "assistant") s.replies++;
      if (prev == null || m.at - prev > IDLE_MS) add(m.at, 1);
      else add(prev, (m.at - prev) / MIN);
      prev = m.at;
    }
    s.minutes = round1(s.minutes);
    for (const d of Object.keys(s.byDay)) s.byDay[d] = round1(s.byDay[d]!);
    out.push(s);
  }
  return out.sort((a, b) => b.start - a.start);
}

// ---------- correlations ----------

/** Pearson's r over pairs where both values exist; null when there is no spread. */
export function pearson(pairs: [number, number][]): number | null {
  const n = pairs.length;
  if (n < 3) return null;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pairs) {
    sx += x;
    sy += y;
  }
  const mx = sx / n;
  const my = sy / n;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (const [x, y] of pairs) {
    cov += (x - mx) * (y - my);
    vx += (x - mx) ** 2;
    vy += (y - my) ** 2;
  }
  if (vx === 0 || vy === 0) return null;
  return cov / Math.sqrt(vx * vy);
}

/** Fewer pairs than this and nothing is claimed. */
export const MIN_PAIRS = 10;

export interface Correlation {
  id: string;
  label: string;
  x: string;
  y: string;
  unit: string;
  n: number;
  need: number;
  r: number | null;
  /** the plain sentence, or why there is none yet */
  text: string;
  points: [number, number][];
}

export function strength(r: number): "no clear" | "a weak" | "a moderate" | "a strong" {
  const a = Math.abs(r);
  if (a < 0.2) return "no clear";
  if (a < 0.4) return "a weak";
  if (a < 0.6) return "a moderate";
  return "a strong";
}

/**
 * One correlation, worded plainly: "On days with more sleep, mood tended to
 * be higher (a moderate link, r = 0.45, 24 days)". Below MIN_PAIRS it says
 * how many more are needed instead.
 */
export function correlate(o: {
  id: string;
  label: string;
  x: string;
  y: string;
  unit: string;
  more: string;
  up: string;
  down: string;
  pairs: [number, number][];
  need?: number;
}): Correlation {
  const need = o.need ?? MIN_PAIRS;
  const n = o.pairs.length;
  const base = { id: o.id, label: o.label, x: o.x, y: o.y, unit: o.unit, n, need, points: o.pairs };
  if (n < need)
    return {
      ...base,
      r: null,
      text: `Not enough yet: ${n} of the ${need} ${o.unit} with both needed.`,
    };
  const r = pearson(o.pairs);
  if (r == null)
    return { ...base, r: null, text: `No spread to compare: one of them never changed.` };
  const s = strength(r);
  const rr = Math.round(r * 100) / 100;
  const tail = `r = ${rr.toFixed(2)}, ${n} ${o.unit}`;
  if (s === "no clear")
    return { ...base, r: rr, text: `No clear link between ${o.x} and ${o.y} (${tail}).` };
  return {
    ...base,
    r: rr,
    text: `${o.more} ${r > 0 ? o.up : o.down} (${s.slice(s.indexOf(" ") + 1)} link, ${tail}).`,
  };
}
