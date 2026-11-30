/**
 * What every hand-drawn chart shares: its measured width, the hover and
 * keyboard pointer, the tooltip, clean axis ticks, the "show as a table"
 * view, and number formats. Charts draw in text and line tokens from
 * styles.css; colour only where it means something.
 */
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";

/** A box's width in px, kept up to date. */
export function useWidth<T extends HTMLElement>(fallback = 600) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth || fallback);
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(120, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fallback]);
  return { ref, w };
}

/**
 * Which mark the pointer or keyboard is on. The svg takes focus once, then
 * ←/→ (or ↑/↓) walk the marks, Home/End jump, Esc lets go.
 */
export function usePointer(n: number) {
  const [i, setI] = useState<number | null>(null);
  const clamp = (x: number) => Math.max(0, Math.min(n - 1, x));
  const onKeyDown = (e: KeyboardEvent) => {
    if (!n) return;
    const k = e.key;
    if (k === "ArrowRight" || k === "ArrowDown") setI((x) => clamp((x ?? -1) + 1));
    else if (k === "ArrowLeft" || k === "ArrowUp") setI((x) => clamp((x ?? n) - 1));
    else if (k === "Home") setI(0);
    else if (k === "End") setI(n - 1);
    else if (k === "Escape") setI(null);
    else return;
    e.preventDefault();
  };
  return {
    i,
    set: setI,
    props: {
      tabIndex: n ? 0 : -1,
      onKeyDown,
      onFocus: () => setI((x) => x ?? n - 1),
      onBlur: () => setI(null),
      onMouseLeave: () => setI(null),
    },
  };
}

/** The tooltip, placed at (x, y) inside a `.chart-box`, kept inside its width. */
export function Tip(props: { x: number; y: number; w: number; children: ReactNode }) {
  const left = Math.max(70, Math.min(props.w - 70, props.x));
  return (
    <div className="chart-tip" style={{ left, top: props.y }} role="status" aria-live="polite">
      {props.children}
    </div>
  );
}

/** Round tick values from 0 to a nice top above max. */
export function ticks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}

/** "1,234", "12.9K" on an axis that reaches ten thousand, "0.05" for small steps. */
export function axisNum(v: number, top: number): string {
  if (top >= 10_000) return `${Math.round(v / 100) / 10}K`.replace(".0K", "K");
  if (Number.isInteger(v)) return v.toLocaleString("en-IN");
  return String(Number(v.toFixed(2)));
}

/** An axis's ticks and their labels; minutes read as hours once they pass 90. */
export function axis(max: number, unit?: "minutes", count = 4) {
  if (unit === "minutes" && max > 90) {
    const values = ticks(max / 60, count).map((h) => h * 60);
    return { values, label: (v: number) => `${axisNum(v / 60, 0)} h` };
  }
  const values = ticks(max, count);
  const top = values.at(-1) ?? 1;
  return { values, label: (v: number) => (unit === "minutes" ? `${v} m` : axisNum(v, top)) };
}

/** Whether column i of n gets its x label: every k-th, the last, and none crowding the last. */
export const labelled = (i: number, n: number, every: number) =>
  i === n - 1 || (i % every === 0 && n - 1 - i >= every * 0.7);

/** Minutes as "45 m", "2 h 05 m", "312 h". */
export function hm(minutes: number | null | undefined): string {
  if (minutes == null) return "–";
  const m = Math.round(minutes);
  if (m < 60) return `${m} m`;
  const h = Math.floor(m / 60);
  if (h >= 100) return `${h} h`;
  return `${h} h ${String(m % 60).padStart(2, "0")} m`;
}

/** Hours with one decimal, "3.5 h". */
export const hrs = (minutes: number) => `${(minutes / 60).toFixed(minutes >= 600 ? 0 : 1)} h`;

export const usd = (v: number) =>
  v === 0 ? "$0" : v < 0.01 ? `$${v.toFixed(4)}` : v < 10 ? `$${v.toFixed(2)}` : `$${v.toFixed(0)}`;

export const pad2 = (h: number) => String(h).padStart(2, "0");

/** The chart's frame: a title for screen readers, the chart, then its data as a table on demand. */
export function Figure(props: {
  label: string;
  children: ReactNode;
  table?: { head: string[]; rows: (string | number)[][] };
}) {
  return (
    <figure className="figure" aria-label={props.label}>
      {props.children}
      {props.table && props.table.rows.length > 0 && (
        <details className="chart-table">
          <summary>Show as a table</summary>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {props.table.head.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {props.table.rows.map((r) => (
                  <tr key={String(r[0])}>
                    {r.map((c, j) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: fixed columns
                      <td key={j} className={j ? "num" : ""}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </figure>
  );
}

/** A chart with nothing to draw yet: say so, and what would fill it. */
export function NoData(props: { children: ReactNode; height?: number }) {
  return (
    <div className="chart-empty" style={{ minHeight: props.height ?? 120 }}>
      {props.children}
    </div>
  );
}

/** The index of the point nearest (x, y) within `within` px, or null. */
export function nearest(
  points: readonly (readonly [number, number])[],
  x: number,
  y: number,
  within = 16,
): number | null {
  let best: number | null = null;
  let bd = within * within;
  points.forEach(([px, py], i) => {
    const d = (px - x) ** 2 + (py - y) ** 2;
    if (d <= bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}
