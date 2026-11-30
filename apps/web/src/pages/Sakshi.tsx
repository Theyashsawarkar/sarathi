/** Sākṣī: what it saw. Music, screen time and agent work over a date range, and every event. */
import { useState } from "react";
import { Columns } from "../charts/Columns";
import { hm, hrs, pad2 } from "../charts/chart";
import { Heat } from "../charts/Heat";
import { type Column, LocalTable, namedSorts, useLocalList } from "../charts/table";
import { addDays, cap, count, dayLabel, shortDay, when } from "../format";
import {
  Card,
  ErrorNote,
  ListStatus,
  ListTools,
  PageHead,
  Select,
  type SortOption,
  useGet,
  useList,
} from "../ui";

// ---------- the daemon's shapes (/api/dash/*, /api/sakshi/*, /api/events) ----------

interface Music {
  from: string;
  to: string;
  totals: { minutes: number; plays: number; skips: number; lateMinutes: number };
  hours: { hour: number; minutes: number }[];
  days: { day: string; minutes: number; lateMinutes: number; plays: number }[];
  artists: {
    id: number;
    artist: string;
    minutes: number;
    plays: number;
    skips: number;
    lastAt: number;
  }[];
  tracks: {
    id: number;
    title: string;
    artist: string;
    minutes: number;
    plays: number;
    skips: number;
    lastAt: number;
  }[];
}
interface Named {
  id: number;
  name: string;
  minutes: number;
  sessions: number;
  lastAt: number;
  deep?: number;
}
interface Screen {
  laptop: {
    minutes: number;
    deepMinutes: number;
    shallowMinutes: number;
    lateMinutes: number;
    sessions: number;
    apps: Named[];
    projects: Named[];
  };
  phone: { present: boolean; minutes: number; lateMinutes: number; apps: Named[] };
  hours: { hour: number; minutes: number; phone: number }[];
  days: {
    day: string;
    minutes: number;
    deep: number;
    late: number;
    phone: number;
    phoneLate: number;
  }[];
}
interface AgentProject {
  id: number;
  project: string;
  prompts: number;
  replies: number;
  sessions: number;
  minutes: number;
  days: Record<string, number>;
  lastAt: number;
}
interface AgentSession {
  id: number;
  key: string;
  agent: string;
  project: string;
  start: string;
  end: string;
  prompts: number;
  replies: number;
  minutes: number;
}
interface Agent {
  totals: { prompts: number; replies: number; sessions: number; minutes: number };
  days: { day: string; minutes: number; prompts: number }[];
  projects: AgentProject[];
  sessions: AgentSession[];
}
interface SakshiEvent {
  id: number;
  source: string;
  kind: string;
  at: string;
  endAt: string | null;
  data: Record<string, unknown>;
}
interface SourceStatus {
  watchers: { name: string; state?: string; why?: string; events?: number; last?: string | null }[];
  sources: { source: string; total: number; lastAt: string | null; last24h: number }[];
}

type Tab = "music" | "screen" | "agent" | "events";
const TABS: { id: Tab; label: string }[] = [
  { id: "music", label: "Music" },
  { id: "screen", label: "Screen time" },
  { id: "agent", label: "Agent work" },
  { id: "events", label: "Every event" },
];

const today = () => new Date().toLocaleDateString("en-CA");

export function Sakshi() {
  // ?tab=screen opens a tab directly (a link from elsewhere)
  const [tab, setTab] = useState<Tab>(() => {
    const t = new URLSearchParams(location.search).get("tab");
    return TABS.some((x) => x.id === t) ? (t as Tab) : "music";
  });
  const [preset, setPreset] = useState("30");
  const [from, setFrom] = useState(addDays(today(), -29));
  const [to, setTo] = useState(today());
  const pick = (p: string) => {
    setPreset(p);
    if (p !== "custom") {
      setTo(today());
      setFrom(addDays(today(), -(Number(p) - 1)));
    }
  };
  const range = `from=${from}&to=${to}`;
  return (
    <>
      <PageHead title="Sākṣī" sub="what it saw">
        <fieldset className="seg span-seg" aria-label="Date range">
          {["7", "30", "90", "custom"].map((p) => (
            <button
              key={p}
              type="button"
              className={preset === p ? "on" : ""}
              aria-pressed={preset === p}
              onClick={() => pick(p)}
            >
              {p === "custom" ? "Custom" : `${p} days`}
            </button>
          ))}
        </fieldset>
        {preset === "custom" && (
          <>
            <input
              className="input date"
              type="date"
              aria-label="From"
              value={from}
              max={to}
              onChange={(e) => e.target.value && setFrom(e.target.value)}
            />
            <input
              className="input date"
              type="date"
              aria-label="To"
              value={to}
              min={from}
              max={today()}
              onChange={(e) => e.target.value && setTo(e.target.value)}
            />
          </>
        )}
      </PageHead>
      <Watchers />
      <nav className="tabs" aria-label="What it saw">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`pill ${tab === t.id ? "on" : ""}`}
            aria-pressed={tab === t.id}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
        <span className="xs faint">
          {dayLabel(from)} – {dayLabel(to)}
        </span>
      </nav>
      {tab === "music" && <MusicTab range={range} />}
      {tab === "screen" && <ScreenTab range={range} />}
      {tab === "agent" && <AgentTab range={range} />}
      {tab === "events" && <EventsTab from={from} to={to} />}
    </>
  );
}

function Watchers() {
  const s = useGet<SourceStatus>("/api/sakshi/status");
  if (!s.data) return s.error ? <ErrorNote onRetry={s.reload}>{s.error}</ErrorNote> : null;
  const by = new Map(s.data.sources.map((x) => [x.source, x]));
  const names = ["music", "screen", "agent", "phone"];
  return (
    <div className="watchers">
      {names.map((n) => {
        const src = by.get(n);
        const w = s.data!.watchers.find((x) => x.name === n);
        const live = !!src && src.last24h > 0;
        return (
          <span key={n} className="pill small" title={w?.why ?? ""}>
            <i className={`dot-s ${live ? "on" : src ? "idle" : ""}`} aria-hidden />
            {cap(n)}
            <span className="faint">
              {src ? `${src.last24h.toLocaleString("en-IN")} in 24 h` : "nothing yet"}
            </span>
          </span>
        );
      })}
    </div>
  );
}

const Kpi = (p: { label: string; value: string; sub?: string; tone?: string }) => (
  <div className="card kpi">
    <h2>{p.label}</h2>
    <div className={`kpi-v ${p.tone ?? ""}`}>{p.value}</div>
    {p.sub && <div className="small dim">{p.sub}</div>}
  </div>
);

const lastSorts = <T extends { id: number; lastAt: number }>() => [
  { id: "newest", label: "Newest", key: (x: T) => x.lastAt, dir: "desc" as const },
  { id: "oldest", label: "Oldest", key: (x: T) => x.lastAt, dir: "asc" as const },
];
const lateHour = (h: number) => h >= 23 || h < 5;
const dayCols = (days: { day: string }[]) => (c: { key: string }, i: number) =>
  i === days.length - 1 ? shortDay(c.key) : shortDay(c.key);

// ---------- music ----------

function MusicTab(props: { range: string }) {
  const m = useGet<Music>(`/api/dash/music?${props.range}`);
  const artists = useLocalList(
    m.data?.artists,
    (a) => [a.artist],
    namedSorts(
      (a) => a.artist,
      [
        { id: "time", label: "Most listened", key: (a) => a.minutes, dir: "desc" },
        { id: "plays", label: "Most plays", key: (a) => a.plays, dir: "desc" },
        { id: "skips", label: "Most skipped", key: (a) => a.skips, dir: "desc" },
        ...lastSorts<Music["artists"][0]>(),
      ],
    ),
  );
  const tracks = useLocalList(
    m.data?.tracks,
    (t) => [t.title, t.artist],
    namedSorts(
      (t) => t.title,
      [
        { id: "time", label: "Most listened", key: (t) => t.minutes, dir: "desc" },
        { id: "plays", label: "Most plays", key: (t) => t.plays, dir: "desc" },
        { id: "skips", label: "Most skipped", key: (t) => t.skips, dir: "desc" },
        ...lastSorts<Music["tracks"][0]>(),
      ],
    ),
  );
  const lateDays = useLocalList(
    m.data?.days.filter((d) => d.lateMinutes > 0).map((d, i) => ({ id: i + 1, ...d })),
    (d) => [d.day, dayLabel(d.day)],
    [
      { id: "newest", label: "Newest", key: (d) => d.day, dir: "desc" },
      { id: "oldest", label: "Oldest", key: (d) => d.day, dir: "asc" },
      { id: "most", label: "Most late listening", key: (d) => d.lateMinutes, dir: "desc" },
      { id: "name", label: "Day name A–Z", key: (d) => dayLabel(d.day), dir: "asc" },
      { id: "name-desc", label: "Day name Z–A", key: (d) => dayLabel(d.day), dir: "desc" },
    ],
  );
  if (m.error && !m.data) return <ErrorNote onRetry={m.reload}>{m.error}</ErrorNote>;
  if (!m.data) return <div className="chart-ph" />;
  const d = m.data;
  const t = d.totals;
  const artistCols: Column<Music["artists"][0]>[] = [
    { head: "Artist", cell: (a) => a.artist },
    { head: "Time", cell: (a) => hm(a.minutes), num: true },
    { head: "Plays", cell: (a) => a.plays, num: true },
    { head: "Skips", cell: (a) => (a.skips ? a.skips : "–"), num: true },
  ];
  const trackCols: Column<Music["tracks"][0]>[] = [
    {
      head: "Track",
      cell: (x) => (
        <>
          {x.title}
          <div className="xs faint">{x.artist}</div>
        </>
      ),
    },
    { head: "Time", cell: (x) => hm(x.minutes), num: true },
    { head: "Plays", cell: (x) => x.plays, num: true },
    { head: "Skips", cell: (x) => (x.skips ? x.skips : "–"), num: true },
  ];
  return (
    <div className="stack">
      <div className="kpis four">
        <Kpi label="Listened" value={hm(t.minutes)} sub={count(t.plays, "play")} />
        <Kpi
          label="Skipped"
          value={t.plays ? `${Math.round((t.skips / t.plays) * 100)}%` : "–"}
          sub={`${count(t.skips, "track")} under half heard`}
        />
        <Kpi
          label="Late night"
          value={hm(t.lateMinutes)}
          sub="23:00 to 05:00"
          tone={t.lateMinutes > 0 ? "peach" : ""}
        />
        <Kpi
          label="Top artist"
          value={d.artists[0]?.artist ?? "–"}
          sub={d.artists[0] ? hm(d.artists[0].minutes) : "nothing heard yet"}
        />
      </div>
      <div className="grid two">
        <Card title="By time of day" aside={<span className="xs faint">late hours in peach</span>}>
          <Columns
            title="Music by hour of the day"
            valueName="Listened"
            cols={d.hours.map((h) => ({
              key: String(h.hour),
              label: `${pad2(h.hour)}:00–${pad2((h.hour + 1) % 24)}:00`,
              value: h.minutes,
              ...(lateHour(h.hour) ? { tone: "peach" as const } : {}),
            }))}
            format={hm}
            unit="minutes"
            every={3}
            xLabel={(c) => pad2(Number(c.key))}
            empty="No music heard in these days."
          />
        </Card>
        <Card title="Each day">
          <Columns
            title="Music each day"
            valueName="Listened"
            cols={d.days.map((x) => ({ key: x.day, label: dayLabel(x.day), value: x.minutes }))}
            format={hm}
            unit="minutes"
            xLabel={dayCols(d.days)}
            more={(c) => {
              const x = d.days.find((y) => y.day === c.key);
              return x?.lateMinutes ? (
                <span className="peach">late: {hm(x.lateMinutes)}</span>
              ) : null;
            }}
            empty="No music heard in these days."
          />
        </Card>
      </div>
      <div className="grid two">
        <Card title="Artists">
          <LocalTable
            list={artists}
            placeholder="Search artists"
            noun="artist"
            empty="No artists heard in these days. Music arrives from any player through MPRIS."
            columns={artistCols}
            bar={(a) => a.minutes}
          />
        </Card>
        <Card title="Tracks">
          <LocalTable
            list={tracks}
            placeholder="Search tracks: title or artist"
            noun="track"
            empty="No tracks heard in these days."
            columns={trackCols}
            bar={(x) => x.minutes}
          />
        </Card>
      </div>
      <Card title="Late nights" aside={<span className="xs faint">music after 23:00</span>}>
        <LocalTable
          list={lateDays}
          placeholder="Search days: “Sat”, “Nov”"
          noun="late night"
          empty="No late-night listening in these days."
          columns={[
            { head: "Day", cell: (x) => dayLabel(x.day) },
            { head: "Late", cell: (x) => hm(x.lateMinutes), num: true },
            { head: "All day", cell: (x) => hm(x.minutes), num: true },
          ]}
          bar={(x) => x.lateMinutes}
        />
      </Card>
    </div>
  );
}

// ---------- screen time ----------

const namedCols = (what: string, deep: boolean): Column<Named>[] => [
  { head: what, cell: (a) => a.name },
  { head: "Time", cell: (a) => hm(a.minutes), num: true },
  ...(deep ? [{ head: "Deep", cell: (a: Named) => (a.deep ? hm(a.deep) : "–"), num: true }] : []),
  { head: "Sessions", cell: (a) => a.sessions, num: true },
];
const namedList = () =>
  namedSorts<Named>(
    (a) => a.name,
    [
      { id: "time", label: "Most time", key: (a) => a.minutes, dir: "desc" },
      { id: "deep", label: "Most deep work", key: (a) => a.deep ?? 0, dir: "desc" },
      { id: "sessions", label: "Most sessions", key: (a) => a.sessions, dir: "desc" },
      ...lastSorts<Named>(),
    ],
  );

function ScreenTab(props: { range: string }) {
  const s = useGet<Screen>(`/api/dash/screen?${props.range}`);
  const apps = useLocalList(s.data?.laptop.apps, (a) => [a.name], namedList());
  const projects = useLocalList(s.data?.laptop.projects, (a) => [a.name], namedList());
  const phoneApps = useLocalList(s.data?.phone.apps, (a) => [a.name], namedList());
  if (s.error && !s.data) return <ErrorNote onRetry={s.reload}>{s.error}</ErrorNote>;
  if (!s.data) return <div className="chart-ph" />;
  const { laptop, phone } = s.data;
  const deepPct = laptop.minutes ? Math.round((laptop.deepMinutes / laptop.minutes) * 100) : null;
  return (
    <div className="stack">
      <div className="kpis">
        <Kpi
          label="Laptop"
          value={hm(laptop.minutes)}
          sub={count(laptop.sessions, "window session")}
        />
        <Kpi
          label="Deep work"
          value={hm(laptop.deepMinutes)}
          sub={deepPct != null ? `${deepPct}% of laptop time` : "nothing yet"}
        />
        <Kpi label="Shallow" value={hm(laptop.shallowMinutes)} sub="everything else" />
        <Kpi
          label="Late nights"
          value={hm(laptop.lateMinutes + phone.lateMinutes)}
          sub="23:00 to 05:00, both screens"
          tone={laptop.lateMinutes + phone.lateMinutes > 0 ? "peach" : ""}
        />
        <Kpi
          label="Phone"
          value={phone.present ? hm(phone.minutes) : "–"}
          sub={phone.present ? count(phone.apps.length, "app") : "not connected yet"}
        />
      </div>
      <div className="grid two">
        <Card
          title="Laptop, deep and shallow"
          aside={<span className="xs faint">deep: 25+ min unbroken in an editor or terminal</span>}
        >
          <Columns
            title="Laptop screen time each day"
            valueName="Laptop"
            partName="Deep work"
            cols={s.data.days.map((x) => ({
              key: x.day,
              label: dayLabel(x.day),
              value: x.minutes,
              part: x.deep,
            }))}
            format={hm}
            unit="minutes"
            xLabel={dayCols(s.data.days)}
            legend={
              <>
                <span className="key part-key" /> deep <span className="key planned-key" /> shallow
              </>
            }
            empty="No laptop time seen in these days. Sākṣī's sway watcher records window focus."
          />
        </Card>
        <Card title="By time of day" aside={<span className="xs faint">late hours in peach</span>}>
          <Columns
            title="Laptop screen time by hour"
            valueName="Laptop"
            cols={s.data.hours.map((h) => ({
              key: String(h.hour),
              label: `${pad2(h.hour)}:00–${pad2((h.hour + 1) % 24)}:00`,
              value: h.minutes,
              ...(lateHour(h.hour) ? { tone: "peach" as const } : {}),
            }))}
            format={hm}
            unit="minutes"
            every={3}
            xLabel={(c) => pad2(Number(c.key))}
            empty="No laptop time seen in these days."
          />
        </Card>
      </div>
      <div className="grid two">
        <Card title="Laptop apps">
          <LocalTable
            list={apps}
            placeholder="Search apps"
            noun="app"
            empty="No apps seen in these days."
            columns={namedCols("App", true)}
            bar={(a) => a.minutes}
          />
        </Card>
        <Card
          title="Projects"
          aside={<span className="xs faint">from window titles naming a project</span>}
        >
          <LocalTable
            list={projects}
            placeholder="Search projects"
            noun="project"
            empty="No window named a known project in these days. Projects are learnt from agent work."
            columns={namedCols("Project", true)}
            bar={(a) => a.minutes}
          />
        </Card>
      </div>
      <Card title="Phone">
        {phone.present ? (
          <div className="grid two">
            <Columns
              title="Phone screen time each day"
              valueName="Phone"
              cols={s.data.days.map((x) => ({
                key: x.day,
                label: dayLabel(x.day),
                value: x.phone,
              }))}
              format={hm}
              unit="minutes"
              xLabel={dayCols(s.data.days)}
              empty="No phone time in these days."
            />
            <LocalTable
              list={phoneApps}
              placeholder="Search phone apps"
              noun="app"
              empty="No phone apps in these days."
              columns={namedCols("App", false)}
              bar={(a) => a.minutes}
            />
          </div>
        ) : (
          <div className="empty">
            No phone screen time yet. It arrives through ekatva once the phone's usage access is
            granted.
          </div>
        )}
      </Card>
    </div>
  );
}

// ---------- agent work ----------

function AgentTab(props: { range: string }) {
  const a = useGet<Agent>(`/api/dash/agent?${props.range}`);
  const projects = useLocalList(
    a.data?.projects,
    (p) => [p.project],
    namedSorts(
      (p) => p.project,
      [
        { id: "time", label: "Most time", key: (p) => p.minutes, dir: "desc" },
        { id: "prompts", label: "Most prompts", key: (p) => p.prompts, dir: "desc" },
        { id: "sessions", label: "Most sessions", key: (p) => p.sessions, dir: "desc" },
        ...lastSorts<AgentProject>(),
      ],
    ),
  );
  const sessions = useLocalList(a.data?.sessions, (s) => [s.project, s.agent], [
    { id: "newest", label: "Newest", key: (s) => s.start, dir: "desc" },
    { id: "oldest", label: "Oldest", key: (s) => s.start, dir: "asc" },
    { id: "name", label: "Project A–Z", key: (s) => s.project, dir: "asc" },
    { id: "name-desc", label: "Project Z–A", key: (s) => s.project, dir: "desc" },
    { id: "prompts", label: "Most prompts", key: (s) => s.prompts, dir: "desc" },
    { id: "time", label: "Longest", key: (s) => s.minutes, dir: "desc" },
  ]);
  if (a.error && !a.data) return <ErrorNote onRetry={a.reload}>{a.error}</ErrorNote>;
  if (!a.data) return <div className="chart-ph" />;
  const d = a.data;
  const top = d.projects.slice(0, 8);
  return (
    <div className="stack">
      <div className="kpis four">
        <Kpi
          label="Prompts"
          value={d.totals.prompts.toLocaleString("en-IN")}
          sub="what you asked: the count that matters"
        />
        <Kpi
          label="Working time"
          value={hrs(d.totals.minutes)}
          sub="active, breaks over 10 min left out"
        />
        <Kpi
          label="Sessions"
          value={d.totals.sessions.toLocaleString("en-IN")}
          sub={count(d.projects.length, "project")}
        />
        <Kpi
          label="Replies"
          value={d.totals.replies.toLocaleString("en-IN")}
          sub="the agents' messages, many per prompt"
        />
      </div>
      <Card
        title="Hours per project, each day"
        aside={<span className="xs faint">the top {top.length}, darker is more</span>}
      >
        <Heat
          title="Agent working time per project per day"
          rows={top.map((p) => ({ name: p.project, cells: d.days.map((x) => p.days[x.day] ?? 0) }))}
          cols={d.days.map((x) => ({ key: x.day, label: dayLabel(x.day), short: shortDay(x.day) }))}
          format={hm}
          empty="No agent work seen in these days. Claude Code and Codex chats arrive by themselves."
        />
      </Card>
      <Card title="Prompts each day">
        <Columns
          title="Prompts each day"
          valueName="Prompts"
          cols={d.days.map((x) => ({ key: x.day, label: dayLabel(x.day), value: x.prompts }))}
          format={(v) => v.toLocaleString("en-IN")}
          xLabel={dayCols(d.days)}
          more={(c) => (
            <span>working: {hm(d.days.find((x) => x.day === c.key)?.minutes ?? 0)}</span>
          )}
          empty="No prompts in these days."
        />
      </Card>
      <div className="grid two">
        <Card title="Projects">
          <LocalTable
            list={projects}
            placeholder="Search projects"
            noun="project"
            empty="No agent work in these days."
            columns={[
              { head: "Project", cell: (p) => p.project },
              { head: "Time", cell: (p) => hm(p.minutes), num: true },
              { head: "Prompts", cell: (p) => p.prompts, num: true },
              { head: "Sessions", cell: (p) => p.sessions, num: true },
            ]}
            bar={(p) => p.minutes}
          />
        </Card>
        <Card title="Sessions">
          <LocalTable
            list={sessions}
            placeholder="Search sessions: project or agent"
            noun="session"
            empty="No agent sessions in these days."
            columns={[
              {
                head: "Session",
                cell: (s) => (
                  <>
                    {s.project}
                    <div className="xs faint">
                      {s.agent} · {when(s.start)}
                    </div>
                  </>
                ),
              },
              { head: "Time", cell: (s) => hm(s.minutes), num: true },
              { head: "Prompts", cell: (s) => s.prompts, num: true },
            ]}
          />
        </Card>
      </div>
    </div>
  );
}

// ---------- every event ----------

const EVENT_SORTS: SortOption<SakshiEvent>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
];

const SOURCES = [
  { id: "", label: "All" },
  { id: "music", label: "Music" },
  { id: "screen", label: "Screen" },
  { id: "agent", label: "Agent" },
  { id: "phone", label: "Phone" },
];

/** What an event was, in a few words. */
function what(e: SakshiEvent): string {
  const d = e.data as Record<string, string | undefined>;
  if (e.source === "music") return [d.artist, d.title].filter(Boolean).join(" – ") || "a track";
  if (e.source === "screen") return [d.app, d.title].filter(Boolean).join(" · ") || "a window";
  if (e.source === "agent") {
    const p = (d.project ?? "").split("/").pop();
    const t = (d.text ?? "").replace(/\s+/g, " ").slice(0, 120);
    return `${p ? `${p}: ` : ""}${t || e.kind}`;
  }
  return d.app ?? d.label ?? d.package ?? e.kind;
}

function EventsTab(props: { from: string; to: string }) {
  const [source, setSource] = useState("");
  const list = useList<SakshiEvent>("/api/events", EVENT_SORTS, {
    source: source || undefined,
    from: props.from,
    to: addDays(props.to, 1),
    limit: "300",
  });
  const rows = list.rows;
  return (
    <Card title="Every event" aside={<span className="xs faint">the 300 that match first</span>}>
      <ListTools
        list={list}
        sorts={EVENT_SORTS}
        placeholder="Search events: artist, app, window, words said"
      >
        <Select label="Source" value={source} options={SOURCES} onChange={setSource} />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {rows && (
        <ListStatus
          n={rows.length}
          noun="event"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={!!source}
          empty="Nothing seen in these days."
        />
      )}
      {rows && rows.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Source</th>
                <th>What</th>
                <th className="num-h">For</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap xs faint">{when(e.at)}</td>
                  <td className="nowrap dim">
                    {e.source}
                    <span className="xs faint"> · {e.kind}</span>
                  </td>
                  <td className="clip">{what(e)}</td>
                  <td className="num nowrap">
                    {e.endAt ? hm((Date.parse(e.endAt) - Date.parse(e.at)) / 60_000) : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
