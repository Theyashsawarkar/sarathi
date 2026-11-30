/** History: volume per week, top sets over time, the rest analysis, and every workout. */
import { useState } from "react";
import { shortDay } from "../format";
import {
  Card,
  ErrorNote,
  ListStatus,
  ListTools,
  Select,
  type SortOption,
  useGet,
  useList,
} from "../ui";
import { type Analysis, clock, type HistoryRow, type Stats } from "./types";

const SORTS: SortOption<HistoryRow>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "volume", label: "Most volume", server: "volume" },
  { id: "feel", label: "Felt best", server: "feel" },
];

export function History() {
  const stats = useGet<Stats>("/api/gym/stats?weeks=12");
  const an = useGet<Analysis>("/api/gym/analysis");
  const list = useList<HistoryRow>("/api/gym/history", SORTS);
  const [top, setTop] = useState("");
  const s = stats.data;
  const chosen = s?.tops.find((t) => t.slug === top) ?? s?.tops[0];
  return (
    <div className="grid vyayama-hist">
      <div className="stack">
        <Card title="Volume per week (kg × reps)">
          {stats.error && <ErrorNote onRetry={stats.reload}>{stats.error}</ErrorNote>}
          {s && <VolumeChart data={s.volume} />}
        </Card>
        <Card
          title="Top sets (estimated 1-rep max)"
          aside={
            s && s.tops.length > 1 ? (
              <Select
                label="Exercise"
                value={chosen?.slug ?? ""}
                options={s.tops.map((t) => ({ id: t.slug, label: t.name }))}
                onChange={setTop}
              />
            ) : null
          }
        >
          {chosen ? (
            <LineChart points={chosen.points} />
          ) : (
            <div className="empty">Log weighted sets and the best one each day shows here.</div>
          )}
        </Card>
        {an.data && <AnalysisCard a={an.data} />}
      </div>
      <Card title="Workouts">
        <ListTools list={list} sorts={SORTS} placeholder="Search workouts, exercises, notes" />
        {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
        {list.rows && (
          <ListStatus
            n={list.rows.length}
            noun="workout"
            searched={list.searched}
            sortLabel={list.sort.label}
            empty="No workouts yet. Today's session logs here as you go."
          />
        )}
        <ul className="hist">
          {(list.rows ?? []).map((w) => (
            <li key={w.id}>
              <div className="row between">
                <span>
                  {w.name} <span className="xs faint">{shortDay(w.day)}</span>
                </span>
                <span className={`xs ${w.finished ? "done" : "wait"}`}>
                  {w.finished ? "finished" : "open"}
                </span>
              </div>
              <div className="xs dim">
                {w.sets} sets · {w.volumeKg.toLocaleString("en-IN")} kg
                {w.minutes != null ? ` · ${w.minutes} min` : ""}
                {w.feel ? ` · felt ${w.feel}/5` : ""}
                {w.top ? ` · top ${w.top.name} ${w.top.reps} × ${w.top.kg} kg` : ""}
              </div>
              <div className="xs faint">{w.exercises.join(", ")}</div>
              {w.note && <div className="xs">{w.note}</div>}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function VolumeChart(props: { data: Stats["volume"] }) {
  const d = props.data;
  if (!d.length) return <div className="empty">No sets in the last 12 weeks.</div>;
  const W = 520;
  const H = 160;
  const max = Math.max(...d.map((x) => x.kg), 1);
  const bw = Math.min(42, (W - 20) / d.length - 8);
  return (
    <svg viewBox={`0 0 ${W} ${H + 24}`} className="gchart" role="img" aria-label="Volume per week">
      {d.map((x, i) => {
        const h = Math.max(2, (x.kg / max) * H);
        const cx = 10 + i * ((W - 20) / d.length) + ((W - 20) / d.length - bw) / 2;
        return (
          <g key={x.week}>
            <rect x={cx} y={H - h} width={bw} height={h} rx={Math.min(10, bw / 2)} className="gbar">
              <title>
                Week of {x.week}: {x.kg.toLocaleString("en-IN")} kg in {x.sets} sets
              </title>
            </rect>
            <text x={cx + bw / 2} y={H + 16} className="glabel" textAnchor="middle">
              {x.week.slice(5)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function LineChart(props: { points: { day: string; kg: number; reps: number; e1rm: number }[] }) {
  const p = props.points;
  const W = 520;
  const H = 150;
  const lo = Math.min(...p.map((x) => x.e1rm)) * 0.95;
  const hi = Math.max(...p.map((x) => x.e1rm)) * 1.05 || 1;
  const xs = (i: number) => (p.length === 1 ? W / 2 : 16 + (i * (W - 32)) / (p.length - 1));
  const ys = (v: number) => H - ((v - lo) / Math.max(0.001, hi - lo)) * (H - 10);
  const path = p.map((x, i) => `${i ? "L" : "M"}${xs(i)},${ys(x.e1rm)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H + 24}`} className="gchart" role="img" aria-label="Top sets">
      <path d={path} className="gline" />
      {p.map((x, i) => (
        <g key={x.day}>
          <circle cx={xs(i)} cy={ys(x.e1rm)} r={4} className="gdot">
            <title>
              {x.day}: {x.reps} × {x.kg} kg (≈ {x.e1rm} kg 1RM)
            </title>
          </circle>
          {(i === 0 || i === p.length - 1 || p.length < 8) && (
            <text x={xs(i)} y={H + 16} className="glabel" textAnchor="middle">
              {x.day.slice(5)}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

function AnalysisCard(props: { a: Analysis }) {
  const a = props.a;
  const lines: { tone: string; text: string }[] = [];
  const { short, normal } = a.restEffect;
  if (short.n >= 2)
    lines.push({
      tone: short.repsLost > normal.repsLost + 0.5 ? "wait" : "soft",
      text: `After a short rest you lose ${short.repsLost} reps on the next set (${short.n} times); after a full rest, ${normal.repsLost}.`,
    });
  for (const l of a.learnt) lines.push({ tone: "peach", text: l.note });
  for (const r of a.restsLonger.filter((r) => !a.learnt.some((l) => l.slug === r.slug)))
    lines.push({
      tone: "soft",
      text: `You rest longer on ${r.name}: ${Math.round(r.share * 100)}% of sets, about ${r.extraS} s more.`,
    });
  if (a.fatigue.avgDrop != null && a.fatigue.sessions >= 2)
    lines.push({
      tone: a.fatigue.avgDrop >= 0.15 ? "wait" : "soft",
      text: `Across a session you do ${Math.round(a.fatigue.avgDrop * 100)}% fewer of the planned reps at the end than at the start.`,
    });
  if (a.badSleep.extraRestS != null && a.badSleep.sets >= 3)
    lines.push({
      tone: "soft",
      text: `On short-sleep days you rest ${clock(Math.abs(a.badSleep.extraRestS))} ${a.badSleep.extraRestS >= 0 ? "more" : "less"} than planned${a.badSleep.otherExtraRestS != null ? ` (other days ${a.badSleep.otherExtraRestS} s)` : ""}.`,
    });
  return (
    <Card title="Rest and fatigue">
      {lines.length ? (
        <ul className="analysis">
          {lines.map((l) => (
            <li key={l.text} className={l.tone}>
              {l.text}
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty">
          After a few workouts this shows how rest changes your next set, and what it learnt.
        </div>
      )}
      <div className="xs faint">
        From {a.sets} sets in {a.workouts} workouts.
      </div>
    </Card>
  );
}
