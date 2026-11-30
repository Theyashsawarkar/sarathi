/**
 * A whole list the page already holds (top artists, apps, projects, jobs),
 * searched and sorted here: the search is case-insensitive with words in
 * any order, sorting is stable with the id as the tie-break.
 */
import { matches, sortBy } from "@sarathi/core";
import { type ReactNode, useState } from "react";
import { Bar, ListStatus, SearchBar, Select } from "../ui";

export interface LocalSort<T> {
  id: string;
  label: string;
  key: (x: T) => string | number | null;
  dir: "asc" | "desc";
}

export function useLocalList<T extends { id: number }>(
  rows: T[] | undefined,
  fields: (x: T) => (string | null | undefined)[],
  sorts: LocalSort<T>[],
) {
  const [q, setQ] = useState("");
  const [sortId, setSortId] = useState(sorts[0]!.id);
  const sort = sorts.find((s) => s.id === sortId) ?? sorts[0]!;
  // the lists are a few hundred rows at most: filtering on each render is cheap
  const shown = rows
    ? sortBy(
        rows.filter((r) => matches(fields(r), q)),
        sort.key,
        sort.dir,
      )
    : undefined;
  return { q, setQ, sort, setSortId, sorts, rows: shown, total: rows?.length ?? 0 };
}

export interface Column<T> {
  head: string;
  cell: (x: T) => ReactNode;
  num?: boolean;
}

/**
 * The search bar, the sort, the status line and the table, with an
 * optional bar showing each row's share of the largest.
 */
export function LocalTable<T extends { id: number }>(props: {
  list: ReturnType<typeof useLocalList<T>>;
  placeholder: string;
  noun: string;
  nouns?: string;
  empty: ReactNode;
  columns: Column<T>[];
  bar?: (x: T) => number;
  limit?: number;
  children?: ReactNode;
}) {
  const { list } = props;
  const [all, setAll] = useState(false);
  const rows = list.rows ?? [];
  const limit = props.limit ?? 12;
  const shown = all ? rows : rows.slice(0, limit);
  const max = props.bar ? Math.max(0, ...rows.map(props.bar)) : 0;
  return (
    <div className="local-table">
      <div className="list-tools">
        <SearchBar value={list.q} onChange={list.setQ} placeholder={props.placeholder} />
        <div className="row wrap">
          <Select
            label="Sort"
            value={list.sort.id}
            options={list.sorts.map((s) => ({ id: s.id, label: s.label }))}
            onChange={list.setSortId}
          />
          {props.children}
        </div>
      </div>
      {list.rows && (
        <ListStatus
          n={rows.length}
          noun={props.noun}
          {...(props.nouns ? { nouns: props.nouns } : {})}
          searched={list.q.trim()}
          sortLabel={list.sort.label}
          empty={props.empty}
        />
      )}
      {shown.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {props.columns.map((c) => (
                  <th key={c.head} className={c.num ? "num-h" : ""}>
                    {c.head}
                  </th>
                ))}
                {props.bar && <th aria-hidden />}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  {props.columns.map((c) => (
                    <td key={c.head} className={c.num ? "num nowrap" : ""}>
                      {c.cell(r)}
                    </td>
                  ))}
                  {props.bar && (
                    <td className="w-bar" aria-hidden>
                      <Bar value={props.bar(r)} max={max} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > limit && (
        <button
          type="button"
          className="pill small ghost self-start"
          onClick={() => setAll((x) => !x)}
        >
          {all ? `Show the top ${limit}` : `Show all ${rows.length.toLocaleString("en-IN")}`}
        </button>
      )}
    </div>
  );
}

/** The usual sorts for a named, timed row. */
export function namedSorts<T extends { id: number }>(
  name: (x: T) => string,
  extra: LocalSort<T>[],
): LocalSort<T>[] {
  return [
    ...extra,
    { id: "name", label: "Name A–Z", key: name, dir: "asc" },
    { id: "name-desc", label: "Name Z–A", key: name, dir: "desc" },
  ];
}
