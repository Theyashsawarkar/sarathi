/**
 * Kuṇḍalī: the life chart. The North Indian 12-house diamond, filled from
 * the user's own data (not planets): each house's score, its trend and the
 * strengths and patterns placed in it; an older version to compare; the
 * report.
 */
import { HOUSES, northChart } from "@sarathi/core";
import { useMemo, useState } from "react";
import { post } from "../api";
import { dayLabel, when } from "../format";
import { Card, Empty, ErrorNote, PageHead, Select, useAction, useGet } from "../ui";

interface Placement {
  text: string;
  kind: "strong" | "weak" | "pattern";
}
interface House {
  house: number;
  score: number;
  scoredBy: "data" | "model" | "both";
  trend: "up" | "down" | "flat" | "new";
  delta: number | null;
  facts: string[];
  placements: Placement[];
  basis: { label: string; value: number; weight: number }[];
}
interface Version {
  id: number;
  houses: House[];
  report: string;
  createdAt: string;
}
interface KundaliView {
  latest: Version | null;
  versions: { id: number; createdAt: string; average: number | null }[];
}

const SIZE = 480;
const CELLS = northChart(SIZE);

/** The report's `## ` sections. */
function sections(md: string): { title: string; body: string }[] {
  return md
    .split(/^## /m)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const nl = s.indexOf("\n");
      return nl < 0
        ? { title: "", body: s }
        : { title: s.slice(0, nl), body: s.slice(nl + 1).trim() };
    });
}

const arrow = (t: House["trend"]) => (t === "up" ? "↑" : t === "down" ? "↓" : "");

export function Kundali() {
  const [tick, setTick] = useState(0);
  const k = useGet<KundaliView>("/api/kundali", tick);
  const [compareId, setCompareId] = useState("");
  const older = useGet<Version>(compareId ? `/api/kundali/${compareId}` : null);
  const [picked, setPicked] = useState(1);
  const build = useAction();
  const latest = k.data?.latest ?? null;
  const then = compareId ? (older.data ?? null) : null;

  const rebuild = () =>
    build.run(async () => {
      await post("/api/kundali/rebuild");
      setTick((t) => t + 1);
    });

  const avg = latest
    ? Math.round(latest.houses.reduce((s, h) => s + h.score, 0) / latest.houses.length)
    : null;
  const olderOptions = (k.data?.versions ?? []).filter((v) => v.id !== latest?.id);

  return (
    <>
      <PageHead
        title="Kuṇḍalī"
        sub={
          latest
            ? `life chart · built ${when(latest.createdAt)} · rebuilt every Sunday night`
            : "life chart, from your own life"
        }
      >
        {olderOptions.length > 0 && (
          <Select
            label="Compare with"
            value={compareId}
            options={[
              { id: "", label: "nothing" },
              ...olderOptions.map((v) => ({
                id: String(v.id),
                label: `${dayLabel(v.createdAt.slice(0, 10))}${v.average != null ? ` (avg ${v.average})` : ""}`,
              })),
            ]}
            onChange={setCompareId}
          />
        )}
        <button type="button" className="pill" onClick={rebuild} disabled={build.busy}>
          {build.busy ? "Building…" : "Rebuild now"}
        </button>
      </PageHead>
      {k.error && <ErrorNote onRetry={k.reload}>{k.error}</ErrorNote>}
      {build.error && <ErrorNote onRetry={rebuild}>{build.error}</ErrorNote>}
      {k.data && !latest && (
        <Empty>
          No Kuṇḍalī yet. It's built every Sunday night from what Sārathi knows: your karma,
          reviews, money, sleep, skills and talks. Press “Rebuild now” to make the first one.
        </Empty>
      )}
      {latest && (
        <div className="grid kundali">
          <Card
            title="The twelve houses"
            aside={avg != null ? <span className="xs faint">average {avg}</span> : null}
          >
            <Chart
              houses={latest.houses}
              then={then?.houses ?? null}
              picked={picked}
              onPick={setPicked}
            />
            <div className="row wrap xs faint k-legend">
              <span>
                <i className="k-dot strong" /> strength
              </span>
              <span>
                <i className="k-dot weak" /> weakness
              </span>
              <span>
                <i className="k-dot pattern" /> pattern
              </span>
              <span>house 1 at the top, counter-clockwise</span>
            </div>
          </Card>
          <div className="stack">
            <HouseCard
              house={latest.houses.find((h) => h.house === picked)!}
              then={then?.houses.find((h) => h.house === picked) ?? null}
            />
            {then && (
              <Compare
                now={latest.houses}
                then={then.houses}
                thenAt={then.createdAt}
                onPick={setPicked}
              />
            )}
          </div>
        </div>
      )}
      {latest && <Report md={latest.report} />}
    </>
  );
}

function Chart(props: {
  houses: House[];
  then: House[] | null;
  picked: number;
  onPick: (n: number) => void;
}) {
  const by = useMemo(() => new Map(props.houses.map((h) => [h.house, h])), [props.houses]);
  const before = useMemo(() => new Map((props.then ?? []).map((h) => [h.house, h])), [props.then]);
  const s = SIZE;
  return (
    <svg
      className="k-chart"
      viewBox={`-4 -4 ${s + 8} ${s + 8}`}
      role="img"
      aria-label="The North Indian life chart: twelve houses with their scores"
    >
      <defs>
        <clipPath id="k-frame">
          <rect x={0} y={0} width={s} height={s} rx={28} />
        </clipPath>
      </defs>
      <g clipPath="url(#k-frame)">
        {CELLS.map((c) => {
          const h = by.get(c.house);
          return (
            // biome-ignore lint/a11y/useSemanticElements: an SVG house can't be a <button>
            <polygon
              key={c.house}
              points={c.points.map((p) => p.join(",")).join(" ")}
              className={`k-cell${props.picked === c.house ? " on" : ""}`}
              onClick={() => props.onPick(c.house)}
              tabIndex={0}
              role="button"
              aria-label={`House ${c.house}, ${HOUSES[c.house - 1]?.domain}: ${h?.score ?? "no score"}`}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && props.onPick(c.house)}
            />
          );
        })}
        <g className="k-lines">
          <line x1={0} y1={0} x2={s} y2={s} />
          <line x1={s} y1={0} x2={0} y2={s} />
          <polygon points={`${s / 2},0 ${s},${s / 2} ${s / 2},${s} 0,${s / 2}`} />
        </g>
      </g>
      <rect className="k-frame" x={0} y={0} width={s} height={s} rx={28} />
      {CELLS.map((c) => {
        const h = by.get(c.house);
        if (!h) return null;
        const [x, y] = c.centre;
        const prev = before.get(c.house);
        const diff = prev ? h.score - prev.score : null;
        const shown = h.placements.slice(0, c.kite ? 3 : 1);
        const top = y - (c.kite ? 26 : 12) - (shown.length > 1 ? 6 : 0);
        return (
          <g key={c.house} className="k-text" pointerEvents="none">
            <text x={x} y={top} className="k-num">
              {c.house} · {HOUSES[c.house - 1]?.name}
            </text>
            <text x={x} y={top + (c.kite ? 28 : 20)} className={c.kite ? "k-score big" : "k-score"}>
              {h.score}
              <tspan className={h.trend === "up" ? "k-up" : h.trend === "down" ? "k-down" : ""}>
                {arrow(h.trend) ? ` ${arrow(h.trend)}` : ""}
              </tspan>
              {diff != null && diff !== 0 && (
                <tspan className={diff > 0 ? "k-up k-diff" : "k-down k-diff"}>
                  {" "}
                  {diff > 0 ? `+${diff}` : diff}
                </tspan>
              )}
            </text>
            {shown.map((p, i) => (
              <text
                key={p.text}
                x={x}
                y={top + (c.kite ? 46 : 34) + i * 14}
                className={`k-place ${p.kind}`}
              >
                {p.text.length > 16 ? `${p.text.slice(0, 15)}…` : p.text}
              </text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function HouseCard(props: { house: House; then: House | null }) {
  const h = props.house;
  const info = HOUSES[h.house - 1]!;
  return (
    <Card
      title={
        <>
          House {h.house} · {info.name}
        </>
      }
      aside={
        <span className="xs faint">
          scored by{" "}
          {h.scoredBy === "both" ? "data and talks" : h.scoredBy === "data" ? "data" : "talks"}
        </span>
      }
    >
      <div className="dim">{info.domain}</div>
      <div className="row k-head">
        <span className="kpi-v">{h.score}</span>
        <span className={h.trend === "up" ? "done" : h.trend === "down" ? "bad" : "faint"}>
          {h.trend === "new"
            ? "first reading"
            : h.trend === "flat"
              ? "about the same as last week"
              : `${h.trend === "up" ? "up" : "down"} ${Math.abs(h.delta ?? 0)} since last week`}
        </span>
        {props.then && (
          <span className="xs faint">
            then {props.then.score} ({h.score - props.then.score >= 0 ? "+" : ""}
            {h.score - props.then.score})
          </span>
        )}
      </div>
      {h.placements.length > 0 && (
        <div className="row wrap">
          {h.placements.map((p) => (
            <span key={p.text} className={`chip k-chip ${p.kind}`}>
              {p.kind === "strong" ? "strong: " : p.kind === "weak" ? "weak: " : ""}
              {p.text}
            </span>
          ))}
        </div>
      )}
      {h.facts.length > 0 ? (
        <ul className="k-facts">
          {h.facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : (
        <div className="xs faint">
          No facts behind this house yet: Sārathi learns them as you talk.
        </div>
      )}
      {h.basis.length > 0 && (
        <div className="k-basis">
          <div className="xs faint">Measured from</div>
          {h.basis.map((b) => (
            <div key={b.label} className="k-basis-row">
              <span className="small">{b.label}</span>
              <span className="bar">
                <i style={{ width: `${Math.round(b.value * 100)}%` }} />
              </span>
              <span className="xs faint num">{Math.round(b.value * 100)}%</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Compare(props: {
  now: House[];
  then: House[];
  thenAt: string;
  onPick: (n: number) => void;
}) {
  return (
    <Card title={`Since ${dayLabel(props.thenAt.slice(0, 10))}`}>
      <table className="vtable">
        <thead>
          <tr>
            <th>House</th>
            <th className="num">Then</th>
            <th className="num">Now</th>
            <th className="num">Change</th>
          </tr>
        </thead>
        <tbody>
          {props.now.map((h) => {
            const t = props.then.find((x) => x.house === h.house);
            const d = t ? h.score - t.score : null;
            return (
              <tr key={h.house} onClick={() => props.onPick(h.house)} className="k-row">
                <td>
                  {h.house}{" "}
                  <span className="faint">{HOUSES[h.house - 1]?.domain.split(",")[0]}</span>
                </td>
                <td className="num faint">{t?.score ?? "–"}</td>
                <td className="num">{h.score}</td>
                <td className={`num ${d == null || d === 0 ? "faint" : d > 0 ? "done" : "bad"}`}>
                  {d == null ? "new" : d > 0 ? `+${d}` : d}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function Report(props: { md: string }) {
  const parts = sections(props.md);
  if (!parts.length) return null;
  return (
    <div className="grid k-report">
      {parts.map((p) => (
        <Card key={p.title} title={p.title || "Report"}>
          {p.body.split(/\n{2,}/).map((para) => (
            <p key={para.slice(0, 40)} className="k-para">
              {para}
            </p>
          ))}
        </Card>
      ))}
    </div>
  );
}
