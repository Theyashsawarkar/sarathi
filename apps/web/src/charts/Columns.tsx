/**
 * Columns from one baseline: days, or the hours of the day. Each column may
 * carry a part drawn inside it (deep work inside screen time) and a limit
 * marker (the day's allowance); a column over its limit turns red, the one
 * colour that means "over".
 */
import type { MouseEvent, ReactNode } from "react";
import { axis, Figure, labelled, NoData, Tip, usePointer, useWidth } from "./chart";

export interface Col {
  key: string;
  label: string;
  value: number;
  /** a part of value, drawn inside it in full ink */
  part?: number | null;
  /** a marker line across the column */
  limit?: number | null;
  /** peach: worth a look (late hours); faint: outside what counts */
  tone?: "peach" | "faint";
}

/** A column's path: 4px rounded top, square at the baseline. */
export function colPath(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function Columns(props: {
  title: string;
  cols: Col[];
  format: (v: number) => string;
  /** values are minutes: the axis reads in hours past 90 */
  unit?: "minutes";
  height?: number;
  /** which x labels to print: every k-th column, plus the last */
  every?: number;
  xLabel?: (c: Col, i: number) => string;
  partName?: string;
  valueName?: string;
  limitName?: string;
  legend?: ReactNode;
  empty: string;
  /** extra lines in the tooltip */
  more?: (c: Col) => ReactNode;
}) {
  const { ref, w } = useWidth<HTMLDivElement>();
  const n = props.cols.length;
  const ptr = usePointer(n);
  const h = props.height ?? 150;
  const padL = 40;
  const padR = 8;
  const padT = 10;
  const padB = 22;
  const iw = Math.max(40, w - padL - padR);
  const ih = h - padT - padB;
  const max = Math.max(0, ...props.cols.map((c) => Math.max(c.value, c.limit ?? 0)));
  const ax = axis(max, props.unit);
  const tk = ax.values;
  const top = tk.at(-1) || 1;
  const slot = iw / Math.max(1, n);
  const cw = Math.max(2, Math.min(24, slot - 2));
  const x = (i: number) => padL + i * slot + (slot - cw) / 2;
  const y = (v: number) => padT + ih - (v / top) * ih;
  const every =
    props.every ?? Math.max(1, Math.ceil(n / Math.max(2, Math.min(8, Math.floor(iw / 48)))));

  if (!props.cols.some((c) => c.value > 0 || (c.limit ?? 0) > 0))
    return (
      <div ref={ref}>
        <NoData height={h}>{props.empty}</NoData>
      </div>
    );

  const a = ptr.i != null ? props.cols[ptr.i] : null;
  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - box.left - padL) / slot);
    ptr.set(i >= 0 && i < n ? i : null);
  };
  const vName = props.valueName ?? props.title;

  return (
    <Figure
      label={props.title}
      table={{
        head: [
          "",
          vName,
          ...(props.partName ? [props.partName] : []),
          ...(props.limitName ? [props.limitName] : []),
        ],
        rows: props.cols.map((c) => [
          c.label,
          props.format(c.value),
          ...(props.partName ? [props.format(c.part ?? 0)] : []),
          ...(props.limitName ? [c.limit != null ? props.format(c.limit) : "–"] : []),
        ]),
      }}
    >
      {props.legend && <div className="chart-legend">{props.legend}</div>}
      <div className="chart-box" ref={ref}>
        <svg
          width={w}
          height={h}
          role="img"
          aria-label={`${props.title}. Use the arrow keys to read each column.`}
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
          {props.cols.map((c, i) => {
            const over = c.limit != null && c.value > c.limit;
            const cls = `mark-col ${over ? "over" : (c.tone ?? "")} ${props.partName ? "has-part" : ""} ${ptr.i === i ? "on" : ""}`;
            return (
              <g key={c.key}>
                <path className={cls} d={colPath(x(i), y(c.value), cw, y(0) - y(c.value))} />
                {c.part != null && c.part > 0 && (
                  <path
                    className="mark-col part"
                    d={colPath(
                      x(i),
                      y(Math.min(c.part, c.value)),
                      cw,
                      y(0) - y(Math.min(c.part, c.value)),
                    )}
                  />
                )}
                {c.limit != null && c.limit > 0 && (
                  <line
                    className="mark-limit"
                    x1={x(i) - 1}
                    x2={x(i) + cw + 1}
                    y1={y(c.limit)}
                    y2={y(c.limit)}
                  />
                )}
                {labelled(i, n, every) && (
                  <text
                    className="axis-t"
                    x={x(i) + cw / 2}
                    y={h - 5}
                    textAnchor={i === n - 1 && n > 1 ? "end" : i === 0 ? "start" : "middle"}
                  >
                    {props.xLabel ? props.xLabel(c, i) : c.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {a && ptr.i != null && (
          <Tip x={x(ptr.i) + cw / 2} y={y(Math.max(a.value, a.limit ?? 0)) - 8} w={w}>
            <b>{a.label}</b>
            <span>
              {vName}: {props.format(a.value)}
            </span>
            {props.partName && (
              <span>
                {props.partName}: {props.format(a.part ?? 0)}
              </span>
            )}
            {props.limitName && a.limit != null && (
              <span>
                {props.limitName}: {props.format(a.limit)}
                {a.value > a.limit ? " · over" : ""}
              </span>
            )}
            {props.more?.(a)}
          </Tip>
        )}
      </div>
    </Figure>
  );
}
