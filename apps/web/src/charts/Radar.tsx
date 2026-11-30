/** The five stats as a radar: each spoke from 0 at the centre to the strongest stat at the rim. */
import { Figure, NoData, nearest, usePointer } from "./chart";

export interface Spoke {
  key: string;
  label: string;
  value: number;
}

export function Radar(props: {
  title: string;
  spokes: Spoke[];
  format: (v: number) => string;
  size?: number;
  empty: string;
}) {
  const n = props.spokes.length;
  const ptr = usePointer(n);
  const size = props.size ?? 240;
  const c = size / 2;
  const R = c - 46;
  const max = Math.max(0, ...props.spokes.map((s) => s.value));
  if (!max) return <NoData height={size * 0.6}>{props.empty}</NoData>;
  const ang = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pt = (i: number, r: number) =>
    [c + Math.cos(ang(i)) * r, c + Math.sin(ang(i)) * r] as const;
  const poly = props.spokes
    .map((s, i) =>
      pt(i, (s.value / max) * R)
        .map((v) => v.toFixed(1))
        .join(","),
    )
    .join(" ");
  const ring = (f: number) =>
    props.spokes
      .map((_, i) =>
        pt(i, R * f)
          .map((v) => v.toFixed(1))
          .join(","),
      )
      .join(" ");
  const a = ptr.i != null ? props.spokes[ptr.i] : null;
  return (
    <Figure
      label={props.title}
      table={{
        head: ["Stat", "Puṇya"],
        rows: props.spokes.map((s) => [s.label, props.format(s.value)]),
      }}
    >
      <div className="radar">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={`${props.title}: ${props.spokes.map((s) => `${s.label} ${props.format(s.value)}`).join(", ")}`}
          className="chart-svg"
          onMouseMove={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            const sx = size / b.width;
            ptr.set(
              nearest(
                props.spokes.map((sp, i) => pt(i, (sp.value / max) * R)),
                (e.clientX - b.left) * sx,
                (e.clientY - b.top) * sx,
                24,
              ),
            );
          }}
          {...ptr.props}
        >
          {[0.25, 0.5, 0.75, 1].map((f) => (
            <polygon key={f} className="radar-ring" points={ring(f)} />
          ))}
          {props.spokes.map((s, i) => {
            const [x, y] = pt(i, R);
            return <line key={s.key} className="grid-line" x1={c} y1={c} x2={x} y2={y} />;
          })}
          <polygon className="radar-shape" points={poly} />
          {props.spokes.map((s, i) => {
            const [x, y] = pt(i, (s.value / max) * R);
            const [lx, ly] = pt(i, R + 16);
            const anchor = Math.abs(lx - c) < 8 ? "middle" : lx > c ? "start" : "end";
            return (
              <g key={s.key}>
                <circle
                  className={`mark-dot ring ${ptr.i === i ? "on" : ""}`}
                  cx={x}
                  cy={y}
                  r={4}
                />
                <text className="radar-t" x={lx} y={ly + 4} textAnchor={anchor}>
                  {s.label.split(" ")[0]}
                </text>
                <text className="axis-t" x={lx} y={ly + 17} textAnchor={anchor}>
                  {props.format(s.value)}
                </text>
              </g>
            );
          })}
        </svg>
        <div className="radar-read xs dim" aria-live="polite">
          {a ? (
            <>
              <b className="ink">{a.label}</b>: {props.format(a.value)} puṇya
            </>
          ) : (
            "Point at a stat, or focus the chart and use the arrow keys."
          )}
        </div>
      </div>
    </Figure>
  );
}
