/** Kurukṣetra: the day at a glance. */
import { ADHYAYAS, type Level, STATS } from "@sarathi/core";
import { useState } from "react";
import { Link } from "../App";
import { type Karma, post, type Stats, type TodayView } from "../api";
import { Columns } from "../charts/Columns";
import { hm } from "../charts/chart";
import { Radar } from "../charts/Radar";
import { Scatter } from "../charts/Scatter";
import { Trend } from "../charts/Trend";
import { addDays, count, dayLabel, rupees, shortDay } from "../format";
import { Card, Empty, ErrorNote, PageHead, useAction, useGet, Verse } from "../ui";

/** /api/dash/overview */
interface DayRow {
  day: string;
  planned: number;
  done: number;
  pct: number | null;
  mood: number | null;
  energy: number | null;
  sleepH: number | null;
  spent: number | null;
  allowance: number | null;
  screenMin: number | null;
  phoneMin: number | null;
  deepMin: number | null;
  musicMin: number | null;
  agentMin: number;
}
interface Streak {
  now: number;
  best: number;
}
interface Correlation {
  id: string;
  label: string;
  x: string;
  y: string;
  unit: string;
  n: number;
  need: number;
  r: number | null;
  text: string;
  points: [number, number][];
}
interface Overview {
  today: string;
  days: number;
  status: {
    level: Level;
    punyaTotal: number;
    toNext: number;
    tapas: number;
    title: string;
    stats: Record<string, number>;
    statsRecent: Record<string, number>;
  };
  streaks: { tapas: Streak; sandhya: Streak; artha: Streak };
  averages: { pct: number | null; mood: number | null; energy: number | null };
  series: DayRow[];
  correlations: Correlation[];
}

export function Kuruksetra() {
  const [tick, setTick] = useState(0);
  const today = useGet<TodayView>("/api/today", tick);
  const stats = useGet<Stats>("/api/stats?days=30", tick);
  const [span, setSpan] = useState(30);
  const over = useGet<Overview>(`/api/dash/overview?days=${span}`, tick);
  const refresh = () => setTick((t) => t + 1);
  const t = today.data;

  if (today.error && !t)
    return (
      <>
        <PageHead title="Kurukṣetra" sub="the overview" />
        <ErrorNote onRetry={today.reload}>{today.error}</ErrorNote>
      </>
    );
  if (!t) return <PageHead title="Kurukṣetra" sub="Gathering the day…" />;

  const done = t.karma.filter((k) => k.status === "done").length;
  const planned = t.karma.filter((k) => k.status !== "moved").length;
  const s = stats.data;

  return (
    <>
      <PageHead title={`Kurukṣetra · ${dayLabel(t.day)}`} sub={`Praṇām, ${t.addressAs}`}>
        <span className="pill">
          Adhyāya {t.level.adhyaya} · {t.level.name}
        </span>
        <span className="pill on">{t.punyaTotal.toLocaleString("en-IN")} puṇya</span>
      </PageHead>

      {s && s.unlogged.length > 0 && <Unlogged days={s.unlogged} onDone={refresh} />}
      {t.reviewOpen && new Date().getHours() >= 19 && (
        <div className="note wait">
          <span>Sandhyā is still open for today: close the day with a short review.</span>
          <Link to="itihasa" className="pill small">
            Open Sandhyā
          </Link>
        </div>
      )}

      <Levels level={t.level} />

      <div className="kpis">
        <Kpi
          label="Puṇya today"
          value={t.punyaToday.toLocaleString("en-IN")}
          sub={`${t.punyaTotal.toLocaleString("en-IN")} in all`}
        />
        <Kpi
          label="Tapas"
          value={count(t.tapas, "day")}
          sub={t.tapas ? "unbroken" : "keeps when 60% of a day is done"}
          tone={t.tapas ? "done" : undefined}
        />
        <Kpi
          label="Karma today"
          value={planned ? `${done} / ${planned}` : "–"}
          sub={planned ? `${Math.round((done / planned) * 100)}% done` : "nothing planned"}
        />
        <Kpi
          label="Ātma-darśana"
          value={s?.predictability != null ? `${s.predictability}%` : "–"}
          sub={s?.predictability != null ? "predictability, 30 days" : "needs a few planned days"}
        />
        <MoneyKpi money={t.money} />
      </div>

      <div className="grid over">
        <div className="stack">
          <Card title="Done and planned, 30 days">
            {s ? (
              <DayChart stats={s} />
            ) : stats.error ? (
              <ErrorNote>{stats.error}</ErrorNote>
            ) : (
              <div className="chart-ph" />
            )}
          </Card>
          <StatusWindow o={over.data} error={over.error} />
        </div>
        <Card
          title="Today's karma"
          aside={planned ? <span className="xs faint">{count(done, "done", "done")}</span> : null}
        >
          <KarmaList today={t} onChange={refresh} />
        </Card>
        <div className="stack">
          {t.next && (
            <Card title="Next">
              <div className="next">
                <b>{t.next.title}</b>
                <div className="small dim">
                  {t.next.at ?? "any time"} · {t.next.minutes} min · {t.next.area} · {t.next.punya}{" "}
                  puṇya
                </div>
                {t.next.detail && <p className="small dim">{t.next.detail}</p>}
              </div>
            </Card>
          )}
          {over.data && <Streaks s={over.data.streaks} />}
          <Card title="The day's verse">
            {t.verse ? (
              <Verse verse={t.verse} />
            ) : (
              <Empty>
                No verses imported yet: the library is empty, so there is no verse today.
              </Empty>
            )}
          </Card>
        </div>
      </div>

      <section className="section">
        <div className="section-head">
          <h2>Trends</h2>
          <fieldset className="seg span-seg" aria-label="How many days">
            {[30, 90].map((d) => (
              <button
                key={d}
                type="button"
                className={span === d ? "on" : ""}
                aria-pressed={span === d}
                onClick={() => setSpan(d)}
              >
                {d} days
              </button>
            ))}
          </fieldset>
        </div>
        {over.error && !over.data && <ErrorNote onRetry={over.reload}>{over.error}</ErrorNote>}
        {over.data && <Trends o={over.data} />}
      </section>

      <section className="section">
        <div className="section-head">
          <h2>What goes with what</h2>
          <span className="xs faint">
            over the last 90 days or more · a link, not a cause · said only with enough data
          </span>
        </div>
        {over.data && <Correlations list={over.data.correlations} />}
      </section>
    </>
  );
}

function Kpi(props: {
  label: string;
  value: string;
  sub: string;
  tone?: "done" | "bad" | "wait" | undefined;
}) {
  return (
    <div className="card kpi">
      <h2>{props.label}</h2>
      <div className="kpi-v">{props.value}</div>
      <div className={`small ${props.tone ?? "dim"}`}>{props.sub}</div>
    </div>
  );
}

function MoneyKpi(props: { money: TodayView["money"] }) {
  const m = props.money;
  if (!m)
    return (
      <div className="card kpi">
        <h2>Artha today</h2>
        <div className="kpi-v faint">–</div>
        <div className="small dim">
          no budget yet · <Link to="artha">set one</Link>
        </div>
      </div>
    );
  const over = m.left < 0;
  return (
    <div className="card kpi">
      <h2>Artha today</h2>
      <div className={`kpi-v ${over ? "bad" : ""}`}>
        {over ? `${rupees(-m.left)} over` : `${rupees(m.left)} left`}
      </div>
      <div className="small dim">
        {rupees(m.spent)} spent of {rupees(m.allowance)}
      </div>
    </div>
  );
}

function Levels(props: { level: TodayView["level"] }) {
  const { adhyaya, into, needed } = props.level;
  return (
    <div className="card levels">
      <div className="segs">
        {ADHYAYAS.map((name, i) => {
          const n = i + 1;
          return (
            <div
              key={name}
              className={`lseg ${n < adhyaya ? "past" : n === adhyaya ? "now" : ""}`}
              title={`${n} · ${name}`}
            >
              {n === adhyaya && <i style={{ width: `${Math.max(4, (into / needed) * 100)}%` }} />}
            </div>
          );
        })}
      </div>
      <div className="row between xs faint">
        <span>1 · {ADHYAYAS[0]}</span>
        <span className="ink">
          {adhyaya} · {ADHYAYAS[adhyaya - 1]}, now: {into.toLocaleString("en-IN")} of{" "}
          {needed.toLocaleString("en-IN")} puṇya
        </span>
        <span>18 · {ADHYAYAS[17]}</span>
      </div>
    </div>
  );
}

function KarmaList(props: { today: TodayView; onChange: () => void }) {
  const { today } = props;
  if (!today.karma.length)
    return (
      <Empty>
        No karma yet today. Sārathi builds tomorrow at 23:00, or ask in{" "}
        <Link to="samvada">Saṃvāda</Link>.
      </Empty>
    );
  return (
    <ul className="karma">
      {today.karma.map((k) => (
        <KarmaRow key={k.id} k={k} next={today.next?.id === k.id} onChange={props.onChange} />
      ))}
    </ul>
  );
}

function KarmaRow(props: { k: Karma; next: boolean; onChange: () => void }) {
  const { k } = props;
  const act = useAction();
  const [skipping, setSkipping] = useState(false);
  const [reason, setReason] = useState("");
  const doIt = (path: string, body?: unknown) =>
    act
      .run(() => post(`/api/karma/${k.id}/${path}`, body))
      .then((ok) => {
        if (ok) {
          setSkipping(false);
          props.onChange();
        }
      });
  const state =
    k.status === "done" ? "d" : k.status === "skipped" ? "s" : k.status === "moved" ? "m" : "";
  return (
    <li className={`krow ${props.next ? "is-next" : ""} st-${k.status}`}>
      <div className="row">
        <button
          type="button"
          className={`chk ${state}`}
          disabled={act.busy || k.status === "moved"}
          aria-label={k.status === "pending" ? `Mark “${k.title}” done` : `Reopen “${k.title}”`}
          title={
            k.status === "pending"
              ? "Done"
              : k.status === "moved"
                ? "Moved to another day"
                : "Reopen"
          }
          onClick={() => (k.status === "pending" ? doIt("done", {}) : doIt("reopen"))}
        >
          {state === "d" ? "✓" : state === "s" ? "–" : state === "m" ? "→" : ""}
        </button>
        <div className="f1">
          <div className="ktitle">{k.title}</div>
          <div className="xs faint">
            {k.at ?? "any time"} · {k.minutes} min · {k.area}
            {k.kind === "nitya" ? " · nitya" : ""}
            {props.next && <span className="peach"> · next</span>}
            {k.status === "skipped" && <span className="wait"> · skipped</span>}
            {k.status === "moved" && <span className="faint"> · moved</span>}
          </div>
        </div>
        <span className={`xs ${k.status === "done" ? "done" : "faint"}`}>+{k.punya}</span>
        {k.status === "pending" && !skipping && (
          <button type="button" className="pill small ghost" onClick={() => setSkipping(true)}>
            Skip
          </button>
        )}
      </div>
      {skipping && (
        <form
          className="skip-form"
          onSubmit={(e) => {
            e.preventDefault();
            doIt("skip", reason.trim() ? { reason: reason.trim() } : {});
          }}
        >
          <input
            // biome-ignore lint/a11y/noAutofocus: the form opens on the user's click, ready to type
            autoFocus
            className="input"
            maxLength={1000}
            placeholder="Why? (a few words, Sārathi will ask about it)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setSkipping(false)}
          />
          <button type="submit" className="pill small on" disabled={act.busy}>
            Skip it
          </button>
          <button type="button" className="pill small ghost" onClick={() => setSkipping(false)}>
            Keep
          </button>
        </form>
      )}
      {act.error && <div className="xs bad">{act.error}</div>}
    </li>
  );
}

function DayChart(props: { stats: Stats }) {
  const { stats } = props;
  const by = new Map(stats.tallies.map((t) => [t.day, t]));
  const days = Array.from({ length: 30 }, (_, i) => addDays(stats.today, i - 29));
  const max = Math.max(1, ...stats.tallies.map((t) => t.planned));
  const any = stats.tallies.some((t) => t.planned > 0);
  return (
    <>
      <div
        className="chart"
        role="img"
        aria-label="Karma done and planned for each of the last 30 days"
      >
        {days.map((d) => {
          const t = by.get(d);
          const p = t?.planned ?? 0;
          const dn = t?.done ?? 0;
          return (
            <div
              key={d}
              className={`col-bar ${d === stats.today ? "today" : ""}`}
              title={`${dayLabel(d)}: ${dn} of ${p} done`}
            >
              <i className="planned" style={{ height: `${(p / max) * 100}%` }}>
                <i className="donebar" style={{ height: p ? `${(dn / p) * 100}%` : 0 }} />
              </i>
            </div>
          );
        })}
      </div>
      <div className="row between xs faint chart-axis">
        <span>{shortDay(days[0]!)}</span>
        <span>
          <span className="key planned-key" /> planned <span className="key done-key" /> done
        </span>
        <span>today</span>
      </div>
      {!any && <div className="small dim">Nothing planned in these 30 days yet.</div>}
    </>
  );
}

/** The status window: adhyāya, puṇya to the next, tapas, the title, and the five stats. */
function StatusWindow(props: { o: Overview | undefined; error: string | null }) {
  const [recent, setRecent] = useState(false);
  const o = props.o;
  if (!o)
    return (
      <Card title="Status">
        {props.error ? <ErrorNote>{props.error}</ErrorNote> : <div className="chart-ph" />}
      </Card>
    );
  const st = o.status;
  const src = recent ? st.statsRecent : st.stats;
  const spokes = (Object.entries(STATS) as [string, string][]).map(([k, label]) => ({
    key: k,
    label,
    value: src[k] ?? 0,
  }));
  return (
    <Card
      title="Status"
      className="status-window"
      aside={
        <fieldset className="seg small-seg" aria-label="Which puṇya">
          <button
            type="button"
            className={recent ? "" : "on"}
            aria-pressed={!recent}
            onClick={() => setRecent(false)}
          >
            All time
          </button>
          <button
            type="button"
            className={recent ? "on" : ""}
            aria-pressed={recent}
            onClick={() => setRecent(true)}
          >
            {o.days} days
          </button>
        </fieldset>
      }
    >
      <div className="status-grid">
        <dl className="status-list">
          <div>
            <dt>Adhyāya</dt>
            <dd>
              {st.level.adhyaya} · {st.level.name}
            </dd>
          </div>
          <div>
            <dt>To the next</dt>
            <dd>
              {st.level.adhyaya === 18 && st.toNext === 0
                ? "the last adhyāya is complete"
                : `${st.toNext.toLocaleString("en-IN")} puṇya`}
            </dd>
          </div>
          <div>
            <dt>Tapas</dt>
            <dd className={st.tapas ? "done" : ""}>{count(st.tapas, "day")}</dd>
          </div>
          <div>
            <dt>Title</dt>
            <dd className="peach">{st.title}</dd>
          </div>
        </dl>
        <Radar
          title={`The five stats, puṇya by area, ${recent ? `last ${o.days} days` : "all time"}`}
          spokes={spokes}
          format={(v) => v.toLocaleString("en-IN")}
          empty={
            recent
              ? `No karma done in the last ${o.days} days, so no stat grew.`
              : "The stats grow as karma is done: nothing done yet."
          }
        />
      </div>
    </Card>
  );
}

function Streaks(props: { s: Overview["streaks"] }) {
  const rows: [string, string, Streak][] = [
    ["Tapas", "days with 60% of karma done", props.s.tapas],
    ["Sandhyā", "days closed with a review", props.s.sandhya],
    ["Artha", "days with expenses logged", props.s.artha],
  ];
  return (
    <Card title="Streaks" aside={<span className="xs faint">now · best in 400 days</span>}>
      <ul className="streaks">
        {rows.map(([name, what, s]) => (
          <li key={name} className="row between">
            <div>
              <b>{name}</b>
              <div className="xs faint">{what}</div>
            </div>
            <div className="streak-v">
              <span className={s.now ? "done" : "faint"}>{s.now}</span>
              <span className="xs faint"> · best {s.best}</span>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

function Trends(props: { o: Overview }) {
  const { series } = props.o;
  const ends: [string, string] = [shortDay(series[0]!.day), "today"];
  const pts = (f: (d: DayRow) => number | null) =>
    series.map((d) => ({ key: d.day, label: dayLabel(d.day), value: f(d) }));
  const aside = (v: number | null, f: (x: number) => string, n: number) => (
    <span className="xs faint">
      {v != null ? `average ${f(v)}` : "nothing yet"} · {count(n, "day")}
    </span>
  );
  const recorded = (f: (d: DayRow) => number | null) => series.filter((d) => f(d) != null).length;
  const screen = (d: DayRow) =>
    d.screenMin == null && d.phoneMin == null ? null : (d.screenMin ?? 0) + (d.phoneMin ?? 0);
  const anyMoney = series.some((d) => d.allowance != null || (d.spent ?? 0) > 0);
  const overDays = series.filter((d) => d.allowance != null && (d.spent ?? 0) > d.allowance).length;
  return (
    <div className="grid trends">
      <Card
        title="Karma done"
        aside={aside(
          avg(series.map((d) => d.pct)),
          (v) => `${Math.round(v)}%`,
          recorded((d) => d.pct),
        )}
      >
        <Trend
          title="Share of the day's karma done"
          points={pts((d) => d.pct)}
          format={(v) => `${Math.round(v)}%`}
          ends={ends}
          empty="No karma planned in these days yet."
        />
      </Card>
      <Card
        title="Mood"
        aside={aside(
          avg(series.map((d) => d.mood)),
          (v) => v.toFixed(1),
          recorded((d) => d.mood),
        )}
      >
        <Trend
          title="Mood from the evening review, 1 to 5"
          points={pts((d) => d.mood)}
          domain={[1, 5]}
          format={(v) => `${v} of 5`}
          ends={ends}
          empty="Mood comes from Sandhyā, the evening review: none given yet."
        />
      </Card>
      <Card
        title="Energy"
        aside={aside(
          avg(series.map((d) => d.energy)),
          (v) => v.toFixed(1),
          recorded((d) => d.energy),
        )}
      >
        <Trend
          title="Energy from the evening review, 1 to 5"
          points={pts((d) => d.energy)}
          domain={[1, 5]}
          format={(v) => `${v} of 5`}
          ends={ends}
          empty="Energy comes from Sandhyā, the evening review: none given yet."
        />
      </Card>
      <Card
        title="Sleep"
        aside={aside(
          avg(series.map((d) => d.sleepH)),
          (v) => `${v.toFixed(1)} h`,
          recorded((d) => d.sleepH),
        )}
      >
        <Trend
          title="Hours slept"
          points={pts((d) => d.sleepH)}
          format={(v) => `${v.toFixed(1)} h`}
          ends={ends}
          empty="No sleep recorded yet. It arrives with the phone's health data, or tell Sārathi."
        />
      </Card>
      <Card
        title="Spent against the allowance"
        aside={
          <span className="xs faint">
            {anyMoney ? `${count(overDays, "day")} over` : "nothing yet"}
          </span>
        }
      >
        <Columns
          title="Spent each day"
          valueName="Spent"
          limitName="Allowance"
          cols={series.map((d) => ({
            key: d.day,
            label: dayLabel(d.day),
            value: (d.spent ?? 0) / 100,
            limit: d.allowance != null ? d.allowance / 100 : null,
          }))}
          format={(v) => rupees(v * 100)}
          xLabel={(c, i) => (i === series.length - 1 ? "today" : shortDay(c.key))}
          legend={
            <>
              <span className="key col-key" /> spent <span className="key limit-key" /> the day's
              allowance <span className="key over-key" /> over
            </>
          }
          empty="No spending or budget yet: set a flexible budget in Artha."
        />
      </Card>
      <Card title="Screen time" aside={aside(avg(series.map(screen)), hm, recorded(screen))}>
        <Trend
          title="Screen time, laptop and phone"
          points={pts(screen)}
          format={hm}
          unit="minutes"
          ends={ends}
          empty="No screen time seen yet: Sākṣī's sway watcher fills this as you work."
        />
      </Card>
    </div>
  );
}

function Correlations(props: { list: Correlation[] }) {
  const fmt = (label: string) => (v: number) =>
    /sleep/.test(label)
      ? `${v.toFixed(1)} h`
      : /mood|felt/.test(label)
        ? `${v}`
        : /karma/.test(label)
          ? `${Math.round(v)}%`
          : hm(v);
  return (
    <div className="grid corr">
      {props.list.map((c) => (
        <Card
          key={c.id}
          title={c.label}
          aside={
            <span className={`xs nowrap ${c.r == null ? "faint" : "dim"}`}>
              {c.r == null ? `${c.n} of ${c.need} ${c.unit}` : `r = ${c.r.toFixed(2)} · n = ${c.n}`}
            </span>
          }
        >
          <p className={`small ${c.r == null ? "dim" : ""}`}>{c.text}</p>
          {c.r != null ? (
            <Scatter
              title={`${c.label}: one dot per ${c.unit === "workouts" ? "workout" : "day"}`}
              points={c.points}
              x={c.x}
              y={c.y}
              fx={fmt(c.x)}
              fy={fmt(c.y)}
              {...(/music|screen|deep/.test(c.x) ? { xUnit: "minutes" as const } : {})}
              {...(/deep/.test(c.y) ? { yUnit: "minutes" as const } : {})}
              empty=""
            />
          ) : (
            <div className="corr-progress">
              <div className="bar" aria-hidden>
                <i className="wait" style={{ width: `${Math.min(100, (c.n / c.need) * 100)}%` }} />
              </div>
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}

function Unlogged(props: { days: string[]; onDone: () => void }) {
  const act = useAction();
  return (
    <div className="note wait">
      <span>
        Expenses not logged for {props.days.map(shortDay).join(", ")}. Log them in{" "}
        <Link to="artha">Artha</Link> or tell Sārathi; if nothing was spent, say so:
      </span>
      <div className="row wrap">
        {props.days.map((d) => (
          <button
            key={d}
            type="button"
            className="pill small"
            disabled={act.busy}
            onClick={() =>
              act
                .run(() => post("/api/expenses/none", { day: d }))
                .then((ok) => ok && props.onDone())
            }
          >
            Nothing spent {shortDay(d)}
          </button>
        ))}
      </div>
      {act.error && <span className="xs bad">{act.error}</span>}
    </div>
  );
}
