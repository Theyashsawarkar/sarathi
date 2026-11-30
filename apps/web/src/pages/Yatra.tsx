/** Yātrā: every version of the plan, and why it changed. */
import { useState } from "react";
import { Link } from "../App";
import { type Plan, post } from "../api";
import { dayLabel, when } from "../format";
import {
  Card,
  Empty,
  ErrorNote,
  ListStatus,
  ListTools,
  PageHead,
  type SortOption,
  useAction,
  useList,
} from "../ui";

const SORTS: SortOption<Plan>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
];

interface Built {
  plan: Plan;
  day: string;
  message: string | null;
}

export function Yatra() {
  const [tick, setTick] = useState(0);
  const list = useList<Plan>("/api/plans", SORTS, {}, tick);
  const [picked, setPicked] = useState<number | null>(null);
  const build = useAction();
  const [built, setBuilt] = useState<Built | null>(null);
  const rows = list.rows;
  const latest = rows?.reduce<Plan | null>((a, p) => (!a || p.version > a.version ? p : a), null);
  const shown = rows?.find((p) => p.id === picked) ?? rows?.[0] ?? null;

  return (
    <>
      <PageHead title="Yātrā" sub="the plan's journey">
        {latest && <span className="pill">v{latest.version} · current</span>}
        <button
          type="button"
          className="pill on"
          disabled={build.busy}
          onClick={() =>
            build.run(async () => {
              const r = await post<Built>("/api/plan", {});
              setBuilt(r);
              setPicked(r.plan.id);
              setTick((t) => t + 1);
            })
          }
        >
          {build.busy ? "Building the plan…" : "Build tomorrow's plan"}
        </button>
      </PageHead>
      {build.busy && (
        <div className="note soft">
          Sārathi is planning tomorrow from the last two weeks. This can take a minute.
        </div>
      )}
      {build.error && <ErrorNote>{build.error}</ErrorNote>}
      {built && !build.busy && (
        <div className="note done">
          <span>
            Plan v{built.plan.version} is ready for {dayLabel(built.day)}.
            {built.message ? " Sārathi left a word in " : ""}
            {built.message ? <Link to="samvada">Saṃvāda</Link> : null}
          </span>
        </div>
      )}
      <div className="grid yatra">
        <Card title="Versions" className="f1">
          <ListTools
            list={list}
            sorts={SORTS}
            placeholder="Search plans: summary, reason, author"
          />
          {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
          {rows && (
            <ListStatus
              n={rows.length}
              noun="plan"
              searched={list.searched}
              sortLabel={list.sort.label}
              empty="No plan yet. Sārathi builds tomorrow's at 23:00, or press “Build tomorrow's plan”."
            />
          )}
          <ol className="timeline">
            {rows?.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={`tl-item ${shown?.id === p.id ? "on" : ""}`}
                  onClick={() => setPicked(p.id)}
                >
                  <span className={`dot ${p.id === latest?.id ? "now" : ""}`} />
                  <span className="f1">
                    <span className="row between">
                      <b>
                        v{p.version} · {p.summary}
                      </b>
                      <span className="xs faint nowrap">{when(p.createdAt)}</span>
                    </span>
                    <span className="xs faint">
                      {typeof p.body.day === "string" ? `for ${dayLabel(p.body.day)} · ` : ""}by{" "}
                      {p.author}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </Card>
        <div className="stack">
          {shown ? (
            <PlanDetail plan={shown} />
          ) : (
            <Card title="The plan">{<Empty>Pick a version to see it.</Empty>}</Card>
          )}
        </div>
      </div>
    </>
  );
}

function PlanDetail(props: { plan: Plan }) {
  const p = props.plan;
  const karma = Array.isArray(p.body.karma) ? p.body.karma : [];
  return (
    <>
      <Card
        title={`v${p.version}: ${p.summary}`}
        aside={<span className="xs faint">{when(p.createdAt)}</span>}
      >
        <p className="why">
          <span className="faint">Why: </span>
          {p.reason}
        </p>
        <div className="xs faint">
          written by {p.author}
          {typeof p.body.day === "string" ? ` · for ${dayLabel(p.body.day)}` : ""}
        </div>
      </Card>
      <Card title="Its karma" className="f1">
        {karma.length === 0 ? (
          <Empty>This version lists no karma.</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>At</th>
                <th>Karma</th>
                <th>Area</th>
                <th className="num">Min</th>
              </tr>
            </thead>
            <tbody>
              {karma.map((k, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a plan's karma has no id; the list never reorders
                <tr key={i}>
                  <td className="nowrap dim">{k.at ?? "any"}</td>
                  <td>
                    {k.title}
                    {k.detail && <div className="xs faint">{k.detail}</div>}
                  </td>
                  <td className="dim">{k.area}</td>
                  <td className="num">{k.minutes ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
