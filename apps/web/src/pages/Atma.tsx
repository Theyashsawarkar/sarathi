/** Ātma: what Sārathi knows about you, who you want to become, and what it still wants to ask. */
import { AREA_STAT } from "@sarathi/core";
import { useState } from "react";
import { type Fact, type Goal, post, type Vision } from "../api";
import { Columns } from "../charts/Columns";
import { usd } from "../charts/chart";
import { type Column, LocalTable, namedSorts, useLocalList } from "../charts/table";
import { cap, count, dayLabel, shortDay, when } from "../format";
import {
  Bar,
  by,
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

const FACT_SORTS: SortOption<Fact>[] = [
  { id: "area", label: "Area", server: "area" },
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "key" },
  { id: "name-desc", label: "Name Z–A", server: "key", client: by<Fact>((f) => f.key, -1) },
];

const GOAL_SORTS: SortOption<Goal>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "due", label: "Due soonest", server: "due" },
  { id: "area", label: "Area", server: "area" },
];

const STATUSES = [
  { id: "", label: "All" },
  { id: "active", label: "Active" },
  { id: "paused", label: "Paused" },
  { id: "done", label: "Done" },
  { id: "dropped", label: "Dropped" },
];

export function Atma() {
  const [goalTick, setGoalTick] = useState(0);
  return (
    <>
      <PageHead title="Ātma" sub="what Sārathi knows about you" />
      <div className="grid atma">
        <Facts />
        <div className="stack">
          <Visions />
          <Goals tick={goalTick} onAdded={() => setGoalTick((t) => t + 1)} />
          <Gaps />
        </div>
      </div>
      <Costs />
      <ModelSetup />
    </>
  );
}

/** The life areas (the protocol's AREAS, without pulling zod into the page). */
const AREAS = Object.keys(AREA_STAT);

// Facts may use areas beyond these.
function areasOf(rows: Fact[] | undefined): string[] {
  return [...new Set([...AREAS, ...(rows ?? []).map((f) => f.area)])].sort();
}

function Facts() {
  const [area, setArea] = useState("");
  const list = useList<Fact>("/api/facts", FACT_SORTS, { area: area || undefined });
  const all = useGet<Fact[]>("/api/facts");
  const rows = list.rows;
  return (
    <Card
      title="Facts"
      className="f1"
      aside={all.data ? <span className="xs faint">{all.data.length} known</span> : null}
    >
      <ListTools list={list} sorts={FACT_SORTS} placeholder="Search facts: area, name, what it is">
        <Select
          label="Area"
          value={area}
          options={[
            { id: "", label: "All" },
            ...areasOf(all.data).map((a) => ({ id: a, label: cap(a) })),
          ]}
          onChange={setArea}
        />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {rows && (
        <ListStatus
          n={rows.length}
          noun="fact"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={!!area}
          empty="Sārathi knows nothing about you yet. It learns as you talk in Saṃvāda."
        />
      )}
      {rows && rows.length > 0 && (
        <table className="facts">
          <thead>
            <tr>
              <th>Area</th>
              <th>Name</th>
              <th>What Sārathi knows</th>
              <th>From</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.id}>
                <td className="dim nowrap">{f.area}</td>
                <td className="nowrap">{f.key.replace(/_/g, " ")}</td>
                <td>
                  {f.value}
                  {f.confidence < 1 && (
                    <span className="xs faint"> · {Math.round(f.confidence * 100)}% sure</span>
                  )}
                </td>
                <td className="xs faint nowrap" title={when(f.createdAt)}>
                  {f.source}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Visions() {
  const v = useGet<Vision[]>("/api/visions");
  return (
    <Card title="Who you want to become">
      {v.error && <ErrorNote onRetry={v.reload}>{v.error}</ErrorNote>}
      {v.data && v.data.length === 0 && (
        <Empty>
          No vision yet. Sārathi asks about it in Saṃvāda: who you want to be in 5 years, 1 year, 90
          days.
        </Empty>
      )}
      {v.data && v.data.length > 0 && (
        <ul className="visions">
          {v.data.map((x) => (
            <li key={x.id}>
              <div className="xs faint">{x.horizon}</div>
              <div>{x.text}</div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Goals(props: { tick: number; onAdded: () => void }) {
  const [status, setStatus] = useState("");
  const list = useList<Goal>("/api/goals", GOAL_SORTS, { status: status || undefined }, props.tick);
  const [adding, setAdding] = useState(false);
  const rows = list.rows;
  return (
    <Card
      title="Goals"
      aside={
        !adding && (
          <button type="button" className="pill small" onClick={() => setAdding(true)}>
            + Add goal
          </button>
        )
      }
    >
      {adding && (
        <AddGoal
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            props.onAdded();
          }}
        />
      )}
      <ListTools
        list={list}
        sorts={GOAL_SORTS}
        placeholder="Search goals: title, area, why, target"
      >
        <Select label="Status" value={status} options={STATUSES} onChange={setStatus} />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {rows && (
        <ListStatus
          n={rows.length}
          noun="goal"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={!!status}
          empty="No goals yet. Add one here, or let Sārathi help you set them in Saṃvāda."
        />
      )}
      <ul className="goals">
        {rows?.map((g) => (
          <li key={g.id}>
            <div className="row between">
              <b>{g.title}</b>
              <span
                className={`xs ${g.status === "done" ? "done" : g.status === "active" ? "faint" : "wait"}`}
              >
                {g.status}
              </span>
            </div>
            <div className="xs faint">
              {g.area}
              {g.target ? ` · target ${g.target}` : ""}
              {g.metric ? ` · ${g.metric}` : ""}
              {g.due ? ` · by ${dayLabel(g.due)}` : ""}
            </div>
            {g.why && <div className="small dim">{g.why}</div>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function AddGoal(props: { onClose: () => void; onAdded: () => void }) {
  const [area, setArea] = useState<string>("body");
  const [title, setTitle] = useState("");
  const [why, setWhy] = useState("");
  const [target, setTarget] = useState("");
  const [due, setDue] = useState("");
  const act = useAction();
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        act
          .run(() =>
            post("/api/goals", {
              area,
              title: title.trim(),
              ...(why.trim() ? { why: why.trim() } : {}),
              ...(target.trim() ? { target: target.trim() } : {}),
              ...(due ? { due } : {}),
            }),
          )
          .then((ok) => ok && props.onAdded());
      }}
    >
      <div className="row wrap">
        <Select
          label="Area"
          value={area}
          options={AREAS.map((a) => ({ id: a, label: cap(a) }))}
          onChange={setArea}
        />
        <input
          className="input date"
          type="date"
          aria-label="Due"
          value={due}
          onChange={(e) => setDue(e.target.value)}
        />
      </div>
      <input
        className="input"
        // biome-ignore lint/a11y/noAutofocus: the form opens on the user's click, ready to type
        autoFocus
        required
        maxLength={200}
        placeholder="The goal"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <input
        className="input"
        maxLength={200}
        placeholder="Target (optional)"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      />
      <textarea
        className="input"
        rows={2}
        maxLength={4000}
        placeholder="Why it matters (optional)"
        value={why}
        onChange={(e) => setWhy(e.target.value)}
      />
      <div className="row">
        <button type="submit" className="btn" disabled={act.busy}>
          Add goal
        </button>
        <button type="button" className="btn ghost" onClick={props.onClose}>
          Cancel
        </button>
        {act.error && <span className="xs bad">{act.error}</span>}
      </div>
    </form>
  );
}

function Gaps() {
  const g = useGet<string[]>("/api/gaps");
  return (
    <Card title="Sārathi still wants to know">
      {g.error && <ErrorNote onRetry={g.reload}>{g.error}</ErrorNote>}
      {g.data && g.data.length === 0 && (
        <Empty>Nothing missing: Sārathi has what it needs to plan.</Empty>
      )}
      {g.data && g.data.length > 0 && (
        <ul className="gaps">
          {g.data.map((x) => {
            const [head, ...rest] = x.split(":");
            return (
              <li key={x} className="small">
                <span className="peach">{head}</span>
                {rest.length ? <span className="dim">:{rest.join(":")}</span> : null}
              </li>
            );
          })}
        </ul>
      )}
      <div className="xs faint">It asks one at a time in Saṃvāda, when the moment fits.</div>
    </Card>
  );
}

// ---------- AI costs and the model config ----------

interface CostRow {
  id: number;
  usd: number;
  calls: number;
  failed: number;
}
interface Costs {
  from: string;
  to: string;
  cap: number;
  spent24h: number;
  total: { usd: number; calls: number; failed: number };
  days: { day: string; usd: number; calls: number; failed: number }[];
  jobs: (CostRow & { job: string; ms: number; inputTokens: number; outputTokens: number })[];
  providers: (CostRow & { provider: string })[];
  models: (CostRow & { provider: string; model: string })[];
}
interface ModelSetup {
  dailyUsdCap: number;
  jobs: { id: number; job: string; targets: { target: string; unavailable: string | null }[] }[];
  providers: {
    id: number;
    name: string;
    kind: "openai" | "cli";
    where: string;
    keyFile: boolean;
    usedBy: string[];
  }[];
}

const costSorts = <T extends CostRow>(name: (x: T) => string) =>
  namedSorts<T>(name, [
    { id: "cost", label: "Most spent", key: (x) => x.usd, dir: "desc" },
    { id: "calls", label: "Most calls", key: (x) => x.calls, dir: "desc" },
    { id: "failed", label: "Most failed", key: (x) => x.failed, dir: "desc" },
  ]);

function costCols<T extends CostRow>(head: string, name: (x: T) => string): Column<T>[] {
  return [
    { head, cell: name },
    { head: "Spent", cell: (x) => usd(x.usd), num: true },
    { head: "Calls", cell: (x) => x.calls.toLocaleString("en-IN"), num: true },
    {
      head: "Failed",
      cell: (x) => (x.failed ? <span className="bad">{x.failed}</span> : "–"),
      num: true,
    },
  ];
}

function Costs() {
  const [days, setDays] = useState("30");
  const c = useGet<Costs>(`/api/dash/costs?days=${days}`);
  const jobs = useLocalList(
    c.data?.jobs,
    (j) => [j.job],
    costSorts((j) => j.job),
  );
  const providers = useLocalList(
    c.data?.providers,
    (p) => [p.provider],
    costSorts((p) => p.provider),
  );
  const models = useLocalList(
    c.data?.models,
    (m) => [m.provider, m.model],
    costSorts((m) => `${m.provider}:${m.model}`),
  );
  const d = c.data;
  const capPct = d ? d.spent24h / d.cap : 0;
  return (
    <section className="section">
      <div className="section-head">
        <h2>AI costs</h2>
        <Select
          label="Days"
          value={days}
          options={[
            { id: "7", label: "7 days" },
            { id: "30", label: "30 days" },
            { id: "90", label: "90 days" },
          ]}
          onChange={setDays}
        />
      </div>
      {c.error && !d && <ErrorNote onRetry={c.reload}>{c.error}</ErrorNote>}
      {d && (
        <div className="stack">
          <div className="grid costs">
            <Card title="The daily cap" aside={<span className="xs faint">the last 24 hours</span>}>
              <div className={`kpi-v ${capPct >= 1 ? "bad" : capPct >= 0.8 ? "wait" : ""}`}>
                {usd(d.spent24h)} <span className="small faint">of {usd(d.cap)}</span>
              </div>
              <Bar
                value={d.spent24h}
                max={d.cap}
                tone={capPct >= 1 ? "bad" : capPct >= 0.8 ? "wait" : undefined}
              />
              <div className="xs faint">
                {capPct >= 1
                  ? "The cap is spent: paid models wait until it frees up; free and local ones still answer."
                  : "Paid calls stop for the day once this is spent. Set dailyUsdCap in ~/.config/sarathi/models.json."}
              </div>
            </Card>
            <Card title={`In ${days} days`}>
              <div className="kpi-v">{usd(d.total.usd)}</div>
              <div className="small dim">
                {count(d.total.calls, "call")}
                {d.total.failed ? (
                  <>
                    {" "}
                    · <span className="bad">{d.total.failed} failed</span>
                  </>
                ) : null}
              </div>
            </Card>
            <Card title="Each day">
              <Columns
                title="AI spend each day"
                valueName="Spent"
                cols={d.days.map((x) => ({ key: x.day, label: dayLabel(x.day), value: x.usd }))}
                format={usd}
                height={120}
                xLabel={(col) => shortDay(col.key)}
                more={(col) => {
                  const x = d.days.find((y) => y.day === col.key);
                  return x ? (
                    <span>
                      {count(x.calls, "call")}
                      {x.failed ? `, ${x.failed} failed` : ""}
                    </span>
                  ) : null;
                }}
                empty="Nothing spent in these days: no paid calls, or only free and local models."
              />
            </Card>
          </div>
          <div className="grid three">
            <Card title="Per job">
              <LocalTable
                list={jobs}
                placeholder="Search jobs"
                noun="job"
                empty="No AI calls in these days."
                columns={[
                  ...costCols<Costs["jobs"][0]>("Job", (j) => j.job),
                  { head: "Avg", cell: (j) => `${(j.ms / 1000).toFixed(1)} s`, num: true },
                ]}
                bar={(j) => j.usd}
              />
            </Card>
            <Card title="Per provider">
              <LocalTable
                list={providers}
                placeholder="Search providers"
                noun="provider"
                empty="No AI calls in these days."
                columns={costCols<Costs["providers"][0]>("Provider", (p) => p.provider)}
                bar={(p) => p.usd}
              />
            </Card>
            <Card title="Per model">
              <LocalTable
                list={models}
                placeholder="Search models"
                noun="model"
                empty="No AI calls in these days."
                columns={costCols<Costs["models"][0]>("Model", (m) => `${m.provider}:${m.model}`)}
                bar={(m) => m.usd}
              />
            </Card>
          </div>
        </div>
      )}
    </section>
  );
}

function ModelSetup() {
  const m = useGet<ModelSetup>("/api/dash/models");
  const jobs = useLocalList(m.data?.jobs, (j) => [j.job, ...j.targets.map((t) => t.target)], [
    { id: "name", label: "Name A–Z", key: (j) => j.job, dir: "asc" },
    { id: "name-desc", label: "Name Z–A", key: (j) => j.job, dir: "desc" },
    { id: "targets", label: "Most targets", key: (j) => j.targets.length, dir: "desc" },
  ]);
  const providers = useLocalList(
    m.data?.providers,
    (p) => [p.name, p.kind, p.where],
    namedSorts(
      (p) => p.name,
      [{ id: "used", label: "Most used", key: (p) => p.usedBy.length, dir: "desc" }],
    ),
  );
  if (m.error && !m.data) return <ErrorNote onRetry={m.reload}>{m.error}</ErrorNote>;
  if (!m.data) return null;
  return (
    <section className="section">
      <div className="section-head">
        <h2>Models</h2>
        <span className="xs faint">
          read-only · ~/.config/sarathi/models.json · each job tries its targets in order
        </span>
      </div>
      <div className="grid two">
        <Card title="Jobs">
          <LocalTable
            list={jobs}
            placeholder="Search jobs and targets"
            noun="job"
            empty="No jobs configured."
            columns={[
              { head: "Job", cell: (j) => j.job },
              {
                head: "Targets, in order",
                cell: (j) => (
                  <div className="row wrap targets">
                    {j.targets.map((t, i) => (
                      <span
                        key={t.target}
                        className={`chip ${t.unavailable ? "off" : i === j.targets.findIndex((x) => !x.unavailable) ? "first" : ""}`}
                        title={t.unavailable ?? "ready"}
                      >
                        {i + 1}. {t.target}
                        {t.unavailable && <span className="xs wait"> · {t.unavailable}</span>}
                      </span>
                    ))}
                  </div>
                ),
              },
            ]}
            limit={20}
          />
        </Card>
        <Card title="Providers">
          <LocalTable
            list={providers}
            placeholder="Search providers"
            noun="provider"
            empty="No providers configured."
            columns={[
              {
                head: "Provider",
                cell: (p) => (
                  <>
                    {p.name}
                    <div className="xs faint">{p.kind === "cli" ? "a command" : "an API"}</div>
                  </>
                ),
              },
              { head: "Where", cell: (p) => <span className="xs dim mono">{p.where}</span> },
              {
                head: "Used by",
                cell: (p) =>
                  p.usedBy.length ? p.usedBy.join(", ") : <span className="faint">no job</span>,
              },
            ]}
            limit={20}
          />
        </Card>
      </div>
    </section>
  );
}
