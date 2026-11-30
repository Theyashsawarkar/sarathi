/**
 * Rows × days as rounded cells, darker (in the ink) for more: agent hours
 * per project per day. One hue, light to strong; an empty cell is the track.
 */
import type { MouseEvent } from "react";
import { Figure, labelled, NoData, Tip, usePointer, useWidth } from "./chart";

export function Heat(props: {
  title: string;
  rows: { name: string; cells: number[] }[];
  cols: { key: string; label: string; short: string }[];
  format: (v: number) => string;
  empty: string;
}) {
  const { ref, w } = useWidth<HTMLDivElement>();
  const nr = props.rows.length;
  const nc = props.cols.length;
  const ptr = usePointer(nr * nc);
  const labelW = Math.min(130, Math.max(70, w * 0.22));
  const cell = Math.max(4, Math.min(22, (w - labelW) / Math.max(1, nc)));
  const rowH = Math.min(22, Math.max(14, cell));
  const top = 4;
  const h = top + nr * rowH + 22;
  const max = Math.max(0, ...props.rows.flatMap((r) => r.cells));
  if (!nr || !max)
    return (
      <div ref={ref}>
        <NoData>{props.empty}</NoData>
      </div>
    );
  const cx = (c: number) => labelW + c * cell;
  const cy = (r: number) => top + r * rowH;
  const at = ptr.i != null ? { r: Math.floor(ptr.i / nc), c: ptr.i % nc } : null;
  const every = Math.max(
    1,
    Math.ceil(nc / Math.max(2, Math.min(6, Math.floor((w - labelW) / 48)))),
  );
  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const c = Math.floor((e.clientX - b.left - labelW) / cell);
    const r = Math.floor((e.clientY - b.top - top) / rowH);
    ptr.set(c >= 0 && c < nc && r >= 0 && r < nr ? r * nc + c : null);
  };
  return (
    <Figure
      label={props.title}
      table={{
        head: ["Day", ...props.rows.map((r) => r.name)],
        rows: props.cols
          .map((c, j) => [c.label, ...props.rows.map((r) => props.format(r.cells[j] ?? 0))])
          .filter((_, j) => props.rows.some((r) => (r.cells[j] ?? 0) > 0)),
      }}
    >
      <div className="chart-box" ref={ref}>
        <svg
          width={w}
          height={h}
          role="img"
          aria-label={`${props.title}. Use the arrow keys to read each cell.`}
          className="chart-svg"
          onMouseMove={onMove}
          {...ptr.props}
        >
          {props.rows.map((r, i) => (
            <g key={r.name}>
              <text
                className="axis-t row-t"
                x={labelW - 8}
                y={cy(i) + rowH / 2 + 4}
                textAnchor="end"
              >
                {r.name.length > 16 ? `${r.name.slice(0, 15)}…` : r.name}
              </text>
              {r.cells.map((v, j) => (
                <rect
                  key={props.cols[j]!.key}
                  className={`heat-cell ${v > 0 ? "" : "zero"} ${at && at.r === i && at.c === j ? "on" : ""}`}
                  x={cx(j) + 1}
                  y={cy(i) + 1}
                  width={cell - 2}
                  height={rowH - 2}
                  rx={Math.min(4, (cell - 2) / 2)}
                  style={v > 0 ? { fillOpacity: 0.18 + 0.82 * (v / max) } : undefined}
                />
              ))}
            </g>
          ))}
          {props.cols.map((c, j) =>
            labelled(j, nc, every) ? (
              <text
                key={c.key}
                className="axis-t"
                x={cx(j) + cell / 2}
                y={h - 5}
                textAnchor={j === nc - 1 ? "end" : "middle"}
              >
                {c.short}
              </text>
            ) : null,
          )}
        </svg>
        {at && (
          <Tip x={cx(at.c) + cell / 2} y={cy(at.r) - 4} w={w}>
            <b>{props.rows[at.r]!.name}</b>
            <span>
              {props.cols[at.c]!.label}: {props.format(props.rows[at.r]!.cells[at.c] ?? 0)}
            </span>
          </Tip>
        )}
      </div>
    </Figure>
  );
}
