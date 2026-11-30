/** The pieces every page shares: data loading, search and sort, cards, empty states, the verse. */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { verse as fetchVerse, get, kindly, qs, type VerseView } from "./api";

// ---------- data ----------

export interface Loaded<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** Loads a path (null = don't load yet); reloads when it changes, keeps old data while loading. */
export function useGet<T>(path: string | null, tick = 0): Loaded<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path != null);
  const [n, setN] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: n and tick ask for a reload
  useEffect(() => {
    if (path == null) return;
    let live = true;
    setLoading(true);
    get<T>(path)
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e) => live && setError(kindly(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [path, n, tick]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data, error, loading, reload };
}

export function useDebounced<T>(value: T, ms = 200): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Runs an action, tracking busy and error; returns whether it worked. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(kindly(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear: () => setError(null) };
}

// ---------- lists: search + sort + filters ----------

export interface SortOption<T> {
  id: string;
  label: string;
  /** the daemon's sort name */
  server: string;
  /** a sort the daemon lacks, done here on the whole (unpaginated) list */
  client?: (rows: T[]) => T[];
}

/** One list page's state: the search, the sort, the filters, and the rows from the daemon. */
export function useList<T>(
  base: string,
  sorts: SortOption<T>[],
  filters: Record<string, string | undefined> = {},
  tick = 0,
) {
  const [q, setQ] = useState("");
  const [sortId, setSortId] = useState(sorts[0]!.id);
  const dq = useDebounced(q.trim());
  const sort = sorts.find((s) => s.id === sortId) ?? sorts[0]!;
  const res = useGet<T[]>(`${base}${qs({ ...filters, q: dq, sort: sort.server })}`, tick);
  const rows = res.data ? (sort.client ? sort.client(res.data) : res.data) : undefined;
  return { q, setQ, searched: dq, sort, setSort: setSortId, rows, ...res };
}

/** Compare for client sorts: stable, nulls last, ties by id. */
export function by<T extends { id: number }>(
  key: (x: T) => string | number | null,
  dir: 1 | -1 = 1,
) {
  return (rows: T[]) =>
    [...rows].sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      if (ka !== kb) {
        if (ka == null) return 1;
        if (kb == null) return -1;
        const c =
          typeof ka === "number" && typeof kb === "number"
            ? ka - kb
            : String(ka).localeCompare(String(kb), "en", { sensitivity: "base" });
        if (c) return c * dir;
      }
      return a.id - b.id;
    });
}

export function SearchBar(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="search">
      <span className="search-icon" aria-hidden>
        ⌕
      </span>
      <input
        ref={ref}
        type="search"
        value={props.value}
        placeholder={props.placeholder}
        aria-label={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && props.onChange("")}
      />
      {props.value && (
        <button
          type="button"
          className="pill small"
          onClick={() => {
            props.onChange("");
            ref.current?.focus();
          }}
        >
          ✕ clear
        </button>
      )}
    </div>
  );
}

export function Select(props: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <label className="select pill">
      <span className="faint">{props.label}:</span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <span aria-hidden className="faint">
        ▾
      </span>
    </label>
  );
}

/** The search bar, the sort and any filters, then a line saying what is shown. */
export function ListTools<T>(props: {
  list: ReturnType<typeof useList<T>>;
  sorts: SortOption<T>[];
  placeholder: string;
  children?: ReactNode;
}) {
  const { list } = props;
  return (
    <div className="list-tools">
      <SearchBar value={list.q} onChange={list.setQ} placeholder={props.placeholder} />
      <div className="row wrap">
        <Select label="Sort" value={list.sort.id} options={props.sorts} onChange={list.setSort} />
        {props.children}
      </div>
    </div>
  );
}

/** "3 of your expenses match “tea”, newest first" or the empty state that names the search. */
export function ListStatus(props: {
  n: number;
  noun: string;
  nouns?: string;
  searched: string;
  sortLabel: string;
  filtered?: boolean;
  empty: ReactNode;
}) {
  const nouns = props.nouns ?? `${props.noun}s`;
  if (props.n === 0) {
    if (props.searched)
      return (
        <Empty>
          No {nouns} match “{props.searched}”{props.filtered ? " with these filters" : ""}. Try
          fewer words, or clear the search.
        </Empty>
      );
    if (props.filtered) return <Empty>No {nouns} with these filters.</Empty>;
    return <Empty>{props.empty}</Empty>;
  }
  return (
    <div className="list-status">
      {props.n.toLocaleString("en-IN")} {props.n === 1 ? props.noun : nouns}
      {props.searched ? <> match “{props.searched}”</> : null}, {props.sortLabel.toLowerCase()}
    </div>
  );
}

// ---------- surfaces ----------

export function Card(props: {
  title?: ReactNode;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`card ${props.className ?? ""}`}>
      {(props.title || props.aside) && (
        <header className="card-head">
          {props.title && <h2>{props.title}</h2>}
          {props.aside}
        </header>
      )}
      {props.children}
    </section>
  );
}

export function Empty(props: { children: ReactNode }) {
  return <div className="empty">{props.children}</div>;
}

export function ErrorNote(props: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="note bad" role="alert">
      <span>{props.children}</span>
      {props.onRetry && (
        <button type="button" className="pill small" onClick={props.onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function PageHead(props: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        {props.sub && <div className="dim small">{props.sub}</div>}
        <h1>{props.title}</h1>
      </div>
      {props.children && <div className="row wrap">{props.children}</div>}
    </header>
  );
}

export function Bar(props: { value: number; max: number; tone?: "bad" | "wait" | "done" }) {
  const pct = props.max > 0 ? Math.min(100, (props.value / props.max) * 100) : 0;
  return (
    <div className="bar" role="progressbar" aria-valuenow={props.value} aria-valuemax={props.max}>
      <i className={props.tone ?? ""} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** 1–5 as five round buttons. */
export function Scale(props: {
  label: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  low: string;
  high: string;
}) {
  return (
    <fieldset className="scale">
      <legend>{props.label}</legend>
      <div className="nums">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            type="button"
            key={n}
            className={props.value === n ? "on" : ""}
            aria-pressed={props.value === n}
            onClick={() => props.onChange(props.value === n ? undefined : n)}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="row between xs faint">
        <span>{props.low}</span>
        <span>{props.high}</span>
      </div>
    </fieldset>
  );
}

/** The chariot wheel. */
export function Wheel(props: { size?: number; className?: string }) {
  const s = props.size ?? 24;
  const spokes = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    return (
      <line
        // biome-ignore lint/suspicious/noArrayIndexKey: eight fixed spokes
        key={i}
        x1={12 + Math.cos(a) * 3}
        y1={12 + Math.sin(a) * 3}
        x2={12 + Math.cos(a) * 9.5}
        y2={12 + Math.sin(a) * 9.5}
      />
    );
  });
  return (
    <svg
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      className={props.className}
      aria-hidden
    >
      <circle cx={12} cy={12} r={10} />
      <circle cx={12} cy={12} r={2.4} />
      {spokes}
    </svg>
  );
}

// ---------- scripture ----------

/** A verse exactly as the library has it: never written here. */
export function Verse(props: { verse: VerseView }) {
  const v = props.verse;
  return (
    <figure className="verse">
      <blockquote className="sk" lang="sa">
        {v.sanskrit}
      </blockquote>
      {v.transliteration && <div className="translit">{v.transliteration}</div>}
      {v.translation && <div className="tr">{v.translation}</div>}
      <figcaption className="ref">
        {v.id}
        {v.translator ? ` · tr. ${v.translator}` : ""} · {v.source}
      </figcaption>
    </figure>
  );
}

/** A verse by id, fetched from the library; nothing if it isn't there. */
export function VerseById(props: { id: string }) {
  const [v, setV] = useState<VerseView | null>(null);
  useEffect(() => {
    let live = true;
    fetchVerse(props.id).then((x) => live && setV(x));
    return () => {
      live = false;
    };
  }, [props.id]);
  return v ? <Verse verse={v} /> : null;
}
