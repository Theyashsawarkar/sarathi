/**
 * Search and sort for every list (the rule for every list page): the search
 * is case-insensitive, its words match in any order, and sorting is stable
 * with the id as the last tie-break.
 */

export function words(q: string | undefined): string[] {
  return (q ?? "")
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/\s+/)
    .filter(Boolean);
}

function fold(s: string): string {
  return s.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

/** Whether every word of q appears in one of the fields, diacritics ignored ("kuruksetra" finds "Kurukṣetra"). */
export function matches(fields: (string | null | undefined)[], q: string | undefined): boolean {
  const ws = words(q);
  if (ws.length === 0) return true;
  const hay = fold(fields.filter(Boolean).join(" "));
  return ws.every((w) => hay.includes(w));
}

export type SortKey<T> = (x: T) => string | number | null | undefined;

/** Sorts a copy by key (asc or desc), ties broken by id ascending. */
export function sortBy<T extends { id: number | string }>(
  xs: T[],
  key: SortKey<T>,
  dir: "asc" | "desc" = "asc",
): T[] {
  const s = dir === "asc" ? 1 : -1;
  return [...xs].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka !== kb) {
      if (ka == null) return 1;
      if (kb == null) return -1;
      const c =
        typeof ka === "number" && typeof kb === "number"
          ? ka - kb
          : String(ka).localeCompare(String(kb), "en", { sensitivity: "base" });
      if (c !== 0) return c * s;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
