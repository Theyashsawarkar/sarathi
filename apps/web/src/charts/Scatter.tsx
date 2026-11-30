/** Two measures, one dot per day (or workout): the picture behind a correlation. */
import { axis, Figure, NoData, nearest, Tip, usePointer, useWidth } from "./chart";

export function Scatter(props: {
  title: string;
  points: [number, number][];
  x: string;
  y: string;
  fx: (v: number) => string;
  fy: (v: number) => string;
  xUnit?: "minutes";
  yUnit?: "minutes";
  empty: string;
  height?: number;
}) {
  const { ref, w } = useWidth<HTMLDivElement>(300);
  const n = props.points.length;
  const ptr = usePointer(n);
  const h = props.height ?? 160;
  const padL = 34;
  const padR = 10;
  const padT = 8;
  const padB = 30;
  const iw = Math.max(40, w - padL - padR);
  const ih = h - padT - padB;
  if (!n)
    return (
      <div ref={ref}>
        <NoData height={h}>{props.empty}</NoData>
      </div>
    );
  const xs = props.points.map((p) => p[0]);
  const ys = props.points.map((p) => p[1]);
  const axX = axis(Math.max(...xs), props.xUnit, 3);
  const axY = axis(Math.max(...ys), props.yUnit, 3);
  const tx = axX.values;
  const ty = axY.values;
  const X = tx.at(-1) || 1;
  const Y = ty.at(-1) || 1;
  const x = (v: number) => padL + (v / X) * iw;
  const y = (v: number) => padT + ih - (v / Y) * ih;
  const a = ptr.i != null ? props.points[ptr.i] : null;
  return (
    <Figure
      label={props.title}
      table={{
        head: [props.x, props.y],
        rows: props.points.map((p, i) => [`${i + 1}. ${props.fx(p[0])}`, props.fy(p[1])]),
      }}
    >
      <div className="chart-box" ref={ref}>
        <svg
          width={w}
          height={h}
          role="img"
          aria-label={`${props.title}: ${n} points. Use the arrow keys to read each one.`}
          className="chart-svg"
          onMouseMove={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            ptr.set(
              nearest(
                props.points.map((p) => [x(p[0]), y(p[1])]),
                e.clientX - b.left,
                e.clientY - b.top,
              ),
            );
          }}
          {...ptr.props}
        >
          {ty.map((t) => (
            <g key={t}>
              <line className="grid-line" x1={padL} x2={padL + iw} y1={y(t)} y2={y(t)} />
              <text className="axis-t" x={padL - 6} y={y(t) + 3.5} textAnchor="end">
                {axY.label(t)}
              </text>
            </g>
          ))}
          {tx.map((t) => (
            <text key={t} className="axis-t" x={x(t)} y={padT + ih + 13} textAnchor="middle">
              {axX.label(t)}
            </text>
          ))}
          <text className="axis-t" x={padL + iw} y={h - 2} textAnchor="end">
            {props.x} →
          </text>
          {props.points.map((p, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: points have no id of their own
            <g key={i}>
              <circle
                className={`mark-dot ring ${ptr.i === i ? "on" : ""}`}
                cx={x(p[0])}
                cy={y(p[1])}
                r={4}
              />
            </g>
          ))}
        </svg>
        {a && (
          <Tip x={x(a[0])} y={y(a[1]) - 8} w={w}>
            <span>
              {props.x}: {props.fx(a[0])}
            </span>
            <span>
              {props.y}: {props.fy(a[1])}
            </span>
          </Tip>
        )}
      </div>
    </Figure>
  );
}
