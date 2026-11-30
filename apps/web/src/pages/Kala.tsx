/** Kāla: the calendar, the letters (weekly and monthly), predictions against what happened, patterns, assessments, the life mode and rewards. */
import { useState } from "react";
import { del, patch, post } from "../api";
import { cap, count, dayLabel, when } from "../format";
import {
  Bar,
  Card,
  Empty,
  ErrorNote,
  ListStatus,
  ListTools,
  PageHead,
  Select,
  type SortOption,
  useAction,
  useGet,
  useList,
} from "../ui";

// ---------- the daemon's shapes ----------

interface CalEvent {
  id: number;
  title: string | null;
  start: string | null;
  end: string | null;
  allDay: boolean;
  day: string | null;
  sarathi: boolean;
  karmaId: number | null;
  data: { location?: string; free?: boolean; link?: string };
}
interface Calendar {
  connected: boolean;
  client: string | null;
  account: string | null;
  write: "all" | "timed" | "main" | "off";
  read: string[];
  lastSyncAt: string | null;
  lastError: string | null;
  today: string;
  events: CalEvent[];
}
interface TrendWeek {
  week: string;
  predictability: number | null;
  predictions: number;
  followed: number | null;
}
interface Rhythm {
  day: string;
  started: string;
  observe: { on: boolean; day: number; left: number };
  lifeMode: { mode: string; until?: string | null; note?: string | null };
  weekCompletion: number | null;
  burnout: { overload: boolean; strained: boolean; signs: string[] };
  load: { load: "full" | "light" | "minimal"; maxKarma: number; reasons: string[] };
  pinned: string | null;
  lifeModes: string[];
  modes: Record<string, string>;
  trend: TrendWeek[];
}
interface Prediction {
  id: number;
  day: string;
  kind: "karma" | "mood" | "energy" | "bedtime" | "screen";
  karmaId: number | null;
  expected: { p?: number; title?: string; value?: number; at?: string; why?: string[] };
  actual: {
    done?: boolean;
    status?: string;
    value?: number;
    at?: string;
    unknown?: boolean;
  } | null;
  score: number | null;
}
interface Letter {
  id: number;
  kind: "weekly" | "monthly" | "report";
  period: string;
  mode: string | null;
  body: string;
  data: Record<string, unknown>;
  createdAt: string;
}
interface Pattern {
  id: number;
  area: string | null;
  text: string;
  confidence: number;
  evidence: number[];
  createdAt: string;
}
interface Assessment {
  id: number;
  kind: "day0" | "monthly";
  day: string;
  data: {
    wheel?: Record<string, number>;
    fitness?: { pushups?: number; plankSeconds?: number; km1Seconds?: number };
    measurements?: Record<string, number>;
    note?: string;
  };
}
interface Reward {
  id: string;
  adhyaya: number;
  text: string;
  unlockedAt?: string | null;
}

const LETTER_SORTS: SortOption<Letter>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "period", label: "Period, latest first", server: "period" },
];
const PATTERN_SORTS: SortOption<Pattern>[] = [
  { id: "confidence", label: "Most sure", server: "confidence" },
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
];
const KINDS = [
  { id: "", label: "All" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
  { id: "report", label: "Report cards" },
];
const KIND_NAME: Record<string, string> = {
  weekly: "Saptāha",
  monthly: "Parva",
  report: "Report card",
};

export function Kala() {
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const rh = useGet<Rhythm>("/api/rhythm", tick);
  const r = rh.data;
  return (
    <>
      <PageHead title="Kāla" sub="calendar & reviews">
        {r && (
          <>
            {r.lifeMode.mode !== "normal" && (
              <span className="pill wait-pill">
                {cap(r.lifeMode.mode)}
                {r.lifeMode.until ? ` until ${dayLabel(r.lifeMode.until)}` : ""}
              </span>
            )}
            {r.observe.on && (
              <span className="pill wait-pill">Observing: day {r.observe.day} of 14</span>
            )}
            {r.burnout.overload && <span className="pill bad-pill">Burnout guard on</span>}
            <span className={`pill ${r.load.load === "full" ? "ghost" : ""}`}>
              Tomorrow: {r.load.load}, ≤ {r.load.maxKarma} karma
            </span>
          </>
        )}
      </PageHead>
      {rh.error && !r && <ErrorNote onRetry={rh.reload}>{rh.error}</ErrorNote>}
      <div className="grid kala">
        <div className="stack">
          <CalendarCard tick={tick} onChange={refresh} />
          <Letters tick={tick} onChange={refresh} />
          <Patterns tick={tick} />
        </div>
        <div className="stack">
          {r && <Predictability r={r} tick={tick} />}
          {r && <LifeMode r={r} onChange={refresh} />}
          <Rewards tick={tick} onChange={refresh} />
          <Assessments tick={tick} />
        </div>
      </div>
    </>
  );
}

// ---------- calendar ----------

const hm = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function CalendarCard(props: { tick: number; onChange: () => void }) {
  const cal = useGet<Calendar>("/api/calendar?days=7", props.tick);
  const act = useAction();
  const [editing, setEditing] = useState(false);
  const c = cal.data;
  const days = c ? [...new Set(c.events.map((e) => e.day).filter((x): x is string => !!x))] : [];
  return (
    <Card
      title="Google Calendar"
      aside={
        c?.connected ? (
          <button
            type="button"
            className="pill small"
            disabled={act.busy}
            onClick={() => act.run(() => post("/api/calendar/sync")).then(props.onChange)}
          >
            {act.busy ? "Syncing…" : "Sync now"}
          </button>
        ) : null
      }
    >
      {cal.error && !c && <ErrorNote onRetry={cal.reload}>{cal.error}</ErrorNote>}
      {c && !c.connected && (
        <div className="note wait">
          <span>
            Not connected.{" "}
            {c.client
              ? "Sign in once and Sārathi reads your days and writes karma to its own calendar."
              : "No Google OAuth client yet: save a Desktop-app client as ~/.config/sarathi/google-client.json."}
          </span>
          {c.client && (
            <button
              type="button"
              className="pill small"
              disabled={act.busy}
              onClick={() => act.run(() => post("/api/calendar/connect"))}
            >
              Connect
            </button>
          )}
        </div>
      )}
      {c?.connected && (
        <div className="small dim kala-cal-meta">
          {c.account ?? "connected"}
          {c.read.length ? ` · reads ${c.read.join(", ")}` : ""} · last sync{" "}
          {c.lastSyncAt ? when(c.lastSyncAt) : "never"}
          {c.lastError && <div className="bad xs">{c.lastError}</div>}
          <div className="row wrap">
            <span>
              Karma written to the Sārathi calendar: <b className="peach">{c.write}</b>
            </span>
            {!editing ? (
              <button type="button" className="pill small ghost" onClick={() => setEditing(true)}>
                Change
              </button>
            ) : (
              <fieldset className="seg kala-seg" aria-label="Which karma go to the calendar">
                {(["all", "timed", "main", "off"] as const).map((m) => (
                  <button
                    type="button"
                    key={m}
                    className={c.write === m ? "on" : ""}
                    onClick={() =>
                      act
                        .run(() => patch("/api/calendar/settings", { write: m }))
                        .then(() => {
                          setEditing(false);
                          props.onChange();
                        })
                    }
                  >
                    {m}
                  </button>
                ))}
              </fieldset>
            )}
          </div>
        </div>
      )}
      {act.error && <div className="xs bad">{act.error}</div>}
      {c?.connected &&
        (days.length ? (
          <ul className="kala-days">
            {days.map((d) => (
              <li key={d}>
                <div className="xs faint">{d === c.today ? "Today" : dayLabel(d)}</div>
                <ul>
                  {c.events
                    .filter((e) => e.day === d)
                    .map((e) => (
                      <li key={e.id} className={`kala-ev ${e.sarathi ? "sar" : ""}`}>
                        <span className="mono xs dim nowrap">
                          {e.allDay || !e.start
                            ? "all day"
                            : `${hm(e.start)}${e.end ? `–${hm(e.end)}` : ""}`}
                        </span>
                        <span className="f1">
                          {e.title ?? "(busy)"}
                          {e.data.location && (
                            <span className="xs faint"> · {e.data.location}</span>
                          )}
                        </span>
                        {e.sarathi && <span className="chip xs">karma</span>}
                        {e.data.free && <span className="xs faint">free</span>}
                      </li>
                    ))}
                </ul>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Nothing in the calendar for the next 7 days.</Empty>
        ))}
    </Card>
  );
}

// ---------- predictability ----------

function TrendChart(props: { weeks: TrendWeek[] }) {
  const w = props.weeks.slice(-12);
  if (!w.some((x) => x.predictability != null || x.followed != null))
    return <Empty>No weeks scored yet. Predictions are made each night and scored the next.</Empty>;
  const W = 320;
  const H = 120;
  const bw = W / Math.max(1, w.length);
  const y = (v: number) => H - (v / 100) * H;
  const line = w
    .map((x, i) => (x.followed == null ? null : `${i * bw + bw / 2},${y(x.followed)}`))
    .filter(Boolean)
    .join(" ");
  return (
    <figure className="kala-trend">
      <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label="Predictability per week">
        {[25, 50, 75].map((g) => (
          <line key={g} x1={0} x2={W} y1={y(g)} y2={y(g)} className="grid-line" />
        ))}
        {w.map((x, i) =>
          x.predictability == null ? null : (
            <rect
              key={x.week}
              x={i * bw + bw * 0.2}
              width={bw * 0.6}
              y={y(x.predictability)}
              height={H - y(x.predictability)}
              rx={4}
              className="kala-bar"
            >
              <title>
                {x.week}: predicted {x.predictability}% right ({x.predictions} predictions)
              </title>
            </rect>
          ),
        )}
        {line && <polyline points={line} className="kala-line" />}
        {w.map((x, i) => (
          <text key={x.week} x={i * bw + bw / 2} y={H + 14} className="axis-t" textAnchor="middle">
            {x.week.slice(-3)}
          </text>
        ))}
      </svg>
      <figcaption className="xs faint">
        <span className="kala-key bar" /> how well Sārathi predicted the week ·{" "}
        <span className="kala-key line" /> share of the plan followed
      </figcaption>
    </figure>
  );
}

function outcome(p: Prediction): string {
  if (!p.actual) return "–";
  if (p.actual.unknown) return "unknown";
  if (p.kind === "karma") return p.actual.done ? "done" : (p.actual.status ?? "not done");
  if (p.kind === "bedtime") return p.actual.at ?? "–";
  if (p.kind === "screen") return `${Math.round((p.actual.value ?? 0) / 6) / 10} h`;
  return `${p.actual.value}/5`;
}
function expected(p: Prediction): string {
  if (p.kind === "karma") return `${Math.round((p.expected.p ?? 0) * 100)}%`;
  if (p.kind === "bedtime") return p.expected.at ?? "–";
  if (p.kind === "screen") return `${Math.round((p.expected.value ?? 0) / 6) / 10} h`;
  return `${p.expected.value}/5`;
}

function Predictability(props: { r: Rhythm; tick: number }) {
  const preds = useGet<Prediction[]>("/api/rhythm/predictions", props.tick);
  const last = props.r.trend.filter((t) => t.predictability != null).at(-1);
  const list = preds.data ?? [];
  const days = [...new Set(list.map((p) => p.day))].slice(0, 4);
  return (
    <Card
      title="Predicted and what happened"
      aside={
        last ? (
          <span className="xs faint">
            {last.week}: {last.predictability}% right
          </span>
        ) : null
      }
    >
      <TrendChart weeks={props.r.trend} />
      {preds.error && <ErrorNote onRetry={preds.reload}>{preds.error}</ErrorNote>}
      {days.length === 0 && !preds.loading && <Empty>No predictions yet.</Empty>}
      {days.map((d) => (
        <div key={d} className="kala-pday">
          <div className="xs faint">{dayLabel(d)}</div>
          <table className="vtable">
            <tbody>
              {list
                .filter((p) => p.day === d)
                .map((p) => (
                  <tr key={p.id}>
                    <td className="dim">{p.kind === "karma" ? p.expected.title : cap(p.kind)}</td>
                    <td className="num" title={p.expected.why?.join(", ")}>
                      {expected(p)}
                    </td>
                    <td
                      className={`num ${
                        p.score == null
                          ? "faint"
                          : p.score >= 0.75
                            ? "done"
                            : p.score < 0.4
                              ? "bad"
                              : "wait"
                      }`}
                    >
                      {outcome(p)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
    </Card>
  );
}

// ---------- letters ----------

function Letters(props: { tick: number; onChange: () => void }) {
  const [kind, setKind] = useState("");
  const list = useList<Letter>(
    "/api/letters",
    LETTER_SORTS,
    { kind: kind || undefined },
    props.tick,
  );
  const act = useAction();
  const [open, setOpen] = useState<number | null>(null);
  return (
    <Card
      title="Letters"
      aside={
        <button
          type="button"
          className="pill small"
          disabled={act.busy}
          onClick={() => act.run(() => post("/api/letters/weekly", {})).then(props.onChange)}
        >
          {act.busy ? "Writing…" : "Write this week's review"}
        </button>
      }
    >
      <ListTools list={list} sorts={LETTER_SORTS} placeholder="Search letters">
        <Select label="Kind" value={kind} options={KINDS} onChange={setKind} />
      </ListTools>
      {act.error && <div className="xs bad">{act.error}</div>}
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {list.rows && (
        <ListStatus
          n={list.rows.length}
          noun="letter"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={!!kind}
          empty="No letters yet. The weekly review comes on Sunday evening, the monthly letter on the 1st."
        />
      )}
      <ul className="kala-letters">
        {list.rows?.map((l) => (
          <li key={l.id}>
            <button
              type="button"
              className="kala-letter-head"
              aria-expanded={open === l.id}
              onClick={() => setOpen(open === l.id ? null : l.id)}
            >
              <span className="f1">
                <b>{KIND_NAME[l.kind] ?? l.kind}</b> <span className="dim">{l.period}</span>
              </span>
              {l.kind === "weekly" && l.data.lighter === true && (
                <span className="chip xs wait">lighter next week</span>
              )}
              <span className="xs faint">{when(l.createdAt)}</span>
            </button>
            <p className={`small ${open === l.id ? "" : "kala-clamp"}`}>{l.body}</p>
            {open === l.id && typeof l.data.change === "string" && (
              <p className="small">
                <span className="peach">One change:</span> {l.data.change}
              </p>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------- patterns ----------

function Patterns(props: { tick: number }) {
  const list = useList<Pattern>("/api/patterns", PATTERN_SORTS, {}, props.tick);
  return (
    <Card title="Patterns" aside={<span className="xs faint">learnt from your answers</span>}>
      <ListTools list={list} sorts={PATTERN_SORTS} placeholder="Search patterns" />
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {list.rows && (
        <ListStatus
          n={list.rows.length}
          noun="pattern"
          searched={list.searched}
          sortLabel={list.sort.label}
          empty="No patterns yet. They come from the “why?” talks about days that went off the plan."
        />
      )}
      <ul className="kala-patterns">
        {list.rows?.map((p) => (
          <li key={p.id}>
            <div className="row between">
              <span>{p.text}</span>
              <span className="xs faint nowrap">{Math.round(p.confidence * 100)}% sure</span>
            </div>
            <Bar value={p.confidence} max={1} />
            <div className="xs faint">
              {p.area ? `${p.area} · ` : ""}
              {count(p.evidence.length, "deviation")}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------- life mode ----------

function LifeMode(props: { r: Rhythm; onChange: () => void }) {
  const { r } = props;
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState(r.lifeMode.mode);
  const [until, setUntil] = useState(r.lifeMode.until ?? "");
  const [note, setNote] = useState(r.lifeMode.note ?? "");
  const act = useAction();
  return (
    <Card
      title="Life mode"
      aside={
        !editing && (
          <button type="button" className="pill small ghost" onClick={() => setEditing(true)}>
            Change
          </button>
        )
      }
    >
      {!editing ? (
        <div className="small">
          <b className={r.lifeMode.mode === "normal" ? "" : "wait"}>{cap(r.lifeMode.mode)}</b>
          {r.lifeMode.until && <span className="dim"> until {dayLabel(r.lifeMode.until)}</span>}
          {r.lifeMode.note && <div className="dim">{r.lifeMode.note}</div>}
          {r.load.reasons.length > 0 && (
            <ul className="xs dim kala-reasons">
              {r.load.reasons.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
          {r.pinned && (
            <div className="xs faint">Voice pinned: {r.modes[r.pinned] ?? r.pinned}</div>
          )}
        </div>
      ) : (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            act
              .run(() =>
                patch("/api/rhythm/mode", {
                  mode,
                  until: mode === "normal" || !until ? null : until,
                  note: note || null,
                }),
              )
              .then((ok) => {
                if (ok) {
                  setEditing(false);
                  props.onChange();
                }
              });
          }}
        >
          <fieldset className="seg" aria-label="Life mode">
            {r.lifeModes.map((m) => (
              <button
                type="button"
                key={m}
                className={mode === m ? "on" : ""}
                onClick={() => setMode(m)}
              >
                {m}
              </button>
            ))}
          </fieldset>
          {mode !== "normal" && (
            <div className="row wrap">
              <label className="xs faint" htmlFor="kala-until">
                Last day
              </label>
              <input
                id="kala-until"
                className="input date"
                type="date"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
              <input
                className="input"
                placeholder="A note (e.g. Pune for work)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          )}
          <div className="row">
            <button type="submit" className="btn" disabled={act.busy}>
              Save
            </button>
            <button type="button" className="btn ghost" onClick={() => setEditing(false)}>
              Cancel
            </button>
            {act.error && <span className="xs bad">{act.error}</span>}
          </div>
        </form>
      )}
    </Card>
  );
}

// ---------- rewards ----------

function Rewards(props: { tick: number; onChange: () => void }) {
  const list = useGet<Reward[]>("/api/rewards", props.tick);
  const [adding, setAdding] = useState(false);
  const [adhyaya, setAdhyaya] = useState("2");
  const [text, setText] = useState("");
  const act = useAction();
  const rows = [...(list.data ?? [])].sort(
    (a, b) => a.adhyaya - b.adhyaya || a.id.localeCompare(b.id),
  );
  return (
    <Card
      title="Rewards"
      aside={
        !adding && (
          <button type="button" className="pill small ghost" onClick={() => setAdding(true)}>
            Add reward
          </button>
        )
      }
    >
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {rows.length === 0 && !adding && (
        <Empty>No rewards yet. Name something real you'll give yourself at an adhyāya.</Empty>
      )}
      <ul className="kala-rewards">
        {rows.map((r) => (
          <li key={r.id} className="row between">
            <span>
              <span className={r.unlockedAt ? "done" : "faint"}>{r.unlockedAt ? "✓" : "○"}</span>{" "}
              <span className="xs faint">adhyāya {r.adhyaya}</span> {r.text}
            </span>
            {!r.unlockedAt && (
              <button
                type="button"
                className="pill small ghost"
                aria-label={`Remove ${r.text}`}
                onClick={() => act.run(() => del(`/api/rewards/${r.id}`)).then(props.onChange)}
              >
                ✕
              </button>
            )}
          </li>
        ))}
      </ul>
      {adding && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            act
              .run(() => post("/api/rewards", { adhyaya: Number(adhyaya), text }))
              .then((ok) => {
                if (ok) {
                  setAdding(false);
                  setText("");
                  props.onChange();
                }
              });
          }}
        >
          <div className="row wrap">
            <Select
              label="At adhyāya"
              value={adhyaya}
              options={Array.from({ length: 18 }, (_, i) => ({
                id: String(i + 1),
                label: String(i + 1),
              }))}
              onChange={setAdhyaya}
            />
            <input
              className="input"
              placeholder="e.g. New running shoes"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <div className="row">
            <button type="submit" className="btn" disabled={act.busy || !text.trim()}>
              Save
            </button>
            <button type="button" className="btn ghost" onClick={() => setAdding(false)}>
              Cancel
            </button>
            {act.error && <span className="xs bad">{act.error}</span>}
          </div>
        </form>
      )}
    </Card>
  );
}

// ---------- assessments ----------

const MEASURE: Record<string, string> = {
  weightKg: "Weight (kg)",
  waistCm: "Waist (cm)",
  chestCm: "Chest (cm)",
  hipsCm: "Hips (cm)",
  bodyFatPct: "Body fat (%)",
};

function Assessments(props: { tick: number }) {
  const list = useGet<Assessment[]>("/api/assessments", props.tick);
  const rows = list.data ?? [];
  const latest = rows[0];
  const first = rows.at(-1);
  const delta = (now?: number, then?: number) =>
    now != null && then != null && latest !== first ? (
      <span className={`xs ${now - then === 0 ? "faint" : "dim"}`}>
        {" "}
        ({now - then > 0 ? "+" : ""}
        {Math.round((now - then) * 10) / 10})
      </span>
    ) : null;
  return (
    <Card
      title="Assessments"
      aside={latest ? <span className="xs faint">{count(rows.length, "check")}</span> : null}
    >
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {!latest && !list.loading && (
        <Empty>
          No assessment yet. The day-0 check (wheel of life, push-ups, plank, a timed 1 km,
          measurements) is done with Sārathi in Saṃvāda or over MCP, then monthly.
        </Empty>
      )}
      {latest && (
        <>
          <div className="xs faint">
            {latest.kind === "day0" ? "Day 0" : "Monthly"} · {dayLabel(latest.day)}
            {first && first !== latest ? ` · changes since ${dayLabel(first.day)}` : ""}
          </div>
          {latest.data.wheel && (
            <ul className="kala-wheel">
              {Object.entries(latest.data.wheel).map(([area, v]) => (
                <li key={area}>
                  <span className="small">{cap(area)}</span>
                  <Bar value={v} max={10} />
                  <span className="xs num">
                    {v}/10{delta(v, first?.data.wheel?.[area])}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <table className="vtable">
            <tbody>
              {latest.data.fitness?.pushups != null && (
                <tr>
                  <td className="dim">Push-ups</td>
                  <td className="num">
                    {latest.data.fitness.pushups}
                    {delta(latest.data.fitness.pushups, first?.data.fitness?.pushups)}
                  </td>
                </tr>
              )}
              {latest.data.fitness?.plankSeconds != null && (
                <tr>
                  <td className="dim">Plank (s)</td>
                  <td className="num">
                    {latest.data.fitness.plankSeconds}
                    {delta(latest.data.fitness.plankSeconds, first?.data.fitness?.plankSeconds)}
                  </td>
                </tr>
              )}
              {latest.data.fitness?.km1Seconds != null && (
                <tr>
                  <td className="dim">1 km</td>
                  <td className="num">
                    {Math.floor(latest.data.fitness.km1Seconds / 60)}:
                    {String(Math.round(latest.data.fitness.km1Seconds % 60)).padStart(2, "0")}
                  </td>
                </tr>
              )}
              {Object.entries(latest.data.measurements ?? {}).map(([k, v]) => (
                <tr key={k}>
                  <td className="dim">{MEASURE[k] ?? k}</td>
                  <td className="num">
                    {v}
                    {delta(v, first?.data.measurements?.[k])}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}
