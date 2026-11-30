/** One measure over days: a 2px line with a faint wash, gaps where nothing was recorded. */
import type { MouseEvent } from "react";
import { axis, Figure, NoData, Tip, usePointer, useWidth } from "./chart";

export interface TrendPoint {
  key: string;
  /** the x label in tooltips ("Mon 30 Nov") */
  label: string;
  value: number | null;
}

export function Trend(props: {
  title: string;
  points: TrendPoint[];
  format: (v: number) => string;
  /** values are minutes: the axis reads in hours past 90 */
  unit?: "minutes";
  /** a fixed scale (mood 1–5); otherwise 0 to a round top */
  domain?: [number, number];
  height?: number;
  /** short x labels at the ends */
  ends?: [string, string];
  empty: string;
}) {
  const { ref, w } = useWidth<HTMLDivElement>();
  const n = props.points.length;
  const ptr = usePointer(n);
  const vals = props.points.map((p) => p.value).filter((v): v is number => v != null);
  const h = props.height ?? 150;
  const padL = 34;
  const padR = 66;
  const padT = 10;
  const padB = 22;
  const iw = Math.max(40, w - padL - padR);
  const ih = h - padT - padB;
  const ax = props.domain
    ? {
        values: Array.from(
          { length: props.domain[1] - props.domain[0] + 1 },
          (_, i) => props.domain![0] + i,
        ),
        label: (v: number) => String(v),
      }
    : axis(Math.max(...vals, 0), props.unit);
  const tk = ax.values;
  const lo = props.domain ? props.domain[0] : 0;
  const hi = props.domain ? props.domain[1] : (tk.at(-1) ?? 1);
  const x = (i: number) => padL + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => padT + ih - ((v - lo) / (hi - lo || 1)) * ih;

  if (!vals.length)
    return (
      <div ref={ref}>
        <NoData height={h}>{props.empty}</NoData>
      </div>
    );

  // the line in runs (a missing day breaks it)
  const runs: { i: number; v: number }[][] = [];
  let cur: { i: number; v: number }[] = [];
  props.points.forEach((p, i) => {
    if (p.value == null) {
      if (cur.length) runs.push(cur);
      cur = [];
    } else cur.push({ i, v: p.value });
  });
  if (cur.length) runs.push(cur);
  const line = (r: { i: number; v: number }[]) =>
    r.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const area = (r: { i: number; v: number }[]) =>
    `${line(r)}L${x(r.at(-1)!.i).toFixed(1)},${y(lo)}L${x(r[0]!.i).toFixed(1)},${y(lo)}Z`;
  const last = [...props.points].reverse().findIndex((p) => p.value != null);
  const lastI = last < 0 ? -1 : n - 1 - last;
  const a = ptr.i != null ? props.points[ptr.i] : null;

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    ptr.set(Math.max(0, Math.min(n - 1, Math.round(((px - padL) / iw) * (n - 1)))));
  };

  return (
    <Figure
      label={props.title}
      table={{
        head: ["Day", props.title],
        rows: props.points
          .filter((p) => p.value != null)
          .map((p) => [p.label, props.format(p.value!)]),
      }}
    >
      <div className="chart-box" ref={ref}>
        <svg
          width={w}
          height={h}
          role="img"
          aria-label={`${props.title}: ${vals.length} of ${n} days recorded. Use the arrow keys to read each day.`}
          className="chart-svg"
          onMouseMove={onMove}
          {...ptr.props}
        >
          {tk.map((t) => (
            <g key={t}>
              <line className="grid-line" x1={padL} x2={padL + iw} y1={y(t)} y2={y(t)} />
              <text className="axis-t" x={padL - 6} y={y(t) + 3.5} textAnchor="end">
                {ax.label(t)}
              </text>
            </g>
          ))}
          {runs.map((r) => (
            <g key={r[0]!.i}>
              {r.length > 1 && <path className="mark-wash" d={area(r)} />}
              {r.length > 1 ? (
                <path className="mark-line" d={line(r)} />
              ) : (
                <circle className="mark-dot" cx={x(r[0]!.i)} cy={y(r[0]!.v)} r={3} />
              )}
            </g>
          ))}
          {lastI >= 0 && ptr.i == null && (
            <>
              <circle
                className="mark-dot ring"
                cx={x(lastI)}
                cy={y(props.points[lastI]!.value!)}
                r={4}
              />
              <text className="end-t" x={x(lastI) + 8} y={y(props.points[lastI]!.value!) + 4}>
                {props.format(props.points[lastI]!.value!)}
              </text>
            </>
          )}
          {a && ptr.i != null && (
            <>
              <line className="cross" x1={x(ptr.i)} x2={x(ptr.i)} y1={padT} y2={padT + ih} />
              {a.value != null && (
                <circle className="mark-dot ring" cx={x(ptr.i)} cy={y(a.value)} r={4.5} />
              )}
            </>
          )}
          {props.ends && (
            <>
              <text className="axis-t" x={padL} y={h - 5}>
                {props.ends[0]}
              </text>
              <text className="axis-t" x={padL + iw} y={h - 5} textAnchor="end">
                {props.ends[1]}
              </text>
            </>
          )}
        </svg>
        {a && ptr.i != null && (
          <Tip x={x(ptr.i)} y={a.value != null ? y(a.value) - 10 : padT} w={w}>
            <b>{a.label}</b>
            <span>{a.value != null ? props.format(a.value) : "nothing recorded"}</span>
          </Tip>
        )}
      </div>
    </Figure>
  );
}
