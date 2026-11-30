/**
 * Places (gym, home, travel) and what each has. Cards open read-only; Edit
 * opens the form. A photo of the gym asks the vision model for a proposal,
 * which the user ticks before it is added.
 */
import { useState } from "react";
import { del, patch, post } from "../api";
import {
  Card,
  ErrorNote,
  ListStatus,
  ListTools,
  type SortOption,
  useAction,
  useGet,
  useList,
} from "../ui";
import type { Catalog, Place, PlaceEquipment } from "./types";

const SORTS: SortOption<Place>[] = [
  { id: "default", label: "Default first", server: "default" },
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "equipment", label: "Most equipment", server: "equipment" },
];

export function Places() {
  const [tick, setTick] = useState(0);
  const list = useList<Place>("/api/gym/places", SORTS, {}, tick);
  const cat = useGet<Catalog>("/api/gym/catalog");
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const refresh = () => setTick((t) => t + 1);
  return (
    <div className="stack">
      <Card
        title="Places"
        aside={
          editing !== "new" && (
            <button type="button" className="pill small" onClick={() => setEditing("new")}>
              + Add a place
            </button>
          )
        }
      >
        <ListTools list={list} sorts={SORTS} placeholder="Search places and equipment" />
        {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
        {list.rows && (
          <ListStatus
            n={list.rows.length}
            noun="place"
            searched={list.searched}
            sortLabel={list.sort.label}
            empty="No places yet. Add your gym (a photo helps) or home, and workouts use only what's there."
          />
        )}
      </Card>
      {editing === "new" && cat.data && (
        <PlaceForm
          catalog={cat.data}
          onDone={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
      <div className="places">
        {(list.rows ?? []).map((p) =>
          editing === p.id && cat.data ? (
            <PlaceForm
              key={p.id}
              place={p}
              catalog={cat.data}
              onDone={() => {
                setEditing(null);
                refresh();
              }}
            />
          ) : (
            <Card
              key={p.id}
              title={
                <>
                  {p.name} <span className="xs faint">{p.kind}</span>
                </>
              }
              aside={
                <div className="row">
                  {p.isDefault && <span className="pill small on">Default</span>}
                  <button type="button" className="pill small" onClick={() => setEditing(p.id)}>
                    Edit
                  </button>
                </div>
              }
            >
              {p.equipment.length ? (
                <div className="row wrap">
                  {p.equipment.map((e) => (
                    <span key={e.slug} className="pill small">
                      {e.name}
                      {e.minKg != null ? ` ${e.minKg}–${e.maxKg} kg` : ""}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="small dim">Bodyweight only.</div>
              )}
            </Card>
          ),
        )}
      </div>
    </div>
  );
}

type Row = Omit<PlaceEquipment, "id">;

function PlaceForm(props: { place?: Place; catalog: Catalog; onDone: () => void }) {
  const p = props.place;
  const [name, setName] = useState(p?.name ?? "");
  const [kind, setKind] = useState<Place["kind"]>(p?.kind ?? "gym");
  const [isDefault, setIsDefault] = useState(p?.isDefault ?? false);
  const [rows, setRows] = useState<Row[]>(p?.equipment ?? []);
  const [proposed, setProposed] = useState<(Row & { take: boolean })[] | null>(null);
  const act = useAction();
  const look = useAction();
  const kinds = props.catalog.equipment.filter((e) => e.slug !== "bodyweight" && e.slug !== "mat");
  const has = (slug: string) => rows.some((r) => r.slug === slug);
  const toggle = (slug: string) => {
    if (has(slug)) setRows(rows.filter((r) => r.slug !== slug));
    else {
      const k = props.catalog.equipment.find((e) => e.slug === slug)!;
      setRows([
        ...rows,
        {
          slug,
          name: k.name,
          minKg: k.minKg ?? null,
          maxKg: k.maxKg ?? null,
          stepKg: k.stepKg ?? null,
          note: null,
        },
      ]);
    }
  };
  const setKg = (slug: string, key: "minKg" | "maxKg" | "stepKg", v: string) =>
    setRows(rows.map((r) => (r.slug === slug ? { ...r, [key]: v === "" ? null : Number(v) } : r)));
  const photo = (file: File) =>
    look.run(async () => {
      const data = await new Promise<string>((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result));
        fr.onerror = () => rej(new Error("couldn't read the photo"));
        fr.readAsDataURL(file);
      });
      const r = await post<{ proposed: Row[] }>("/api/gym/places/propose", { photo: data });
      setProposed(r.proposed.map((x) => ({ ...x, take: !has(x.slug) })));
    });
  const groups = [...new Set(kinds.map((k) => k.group))];
  return (
    <Card title={p ? `Edit ${p.name}` : "A new place"}>
      <div className="form">
        <label className="field">
          Name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="row wrap">
          {(["gym", "home", "travel"] as const).map((k) => (
            <button
              type="button"
              key={k}
              className={`pill small ${kind === k ? "on" : ""}`}
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
            >
              {k}
            </button>
          ))}
          <button
            type="button"
            className={`pill small ${isDefault ? "on" : ""}`}
            aria-pressed={isDefault}
            onClick={() => setIsDefault(!isDefault)}
          >
            Default place
          </button>
        </div>
        <div className="row wrap">
          <label className="pill small photo-pick">
            {look.busy ? "Looking at the photo…" : "Propose from a photo"}
            <input
              type="file"
              accept="image/*"
              hidden
              disabled={look.busy}
              onChange={(e) => e.target.files?.[0] && photo(e.target.files[0])}
            />
          </label>
          <span className="xs faint">A model looks at it; you tick what's right.</span>
        </div>
        {look.error && <div className="xs bad">{look.error}</div>}
        {proposed && (
          <div className="note soft">
            <div className="stack">
              <span className="small">It sees:</span>
              <div className="row wrap">
                {proposed.length === 0 && <span className="xs">nothing it knows</span>}
                {proposed.map((x, i) => (
                  <button
                    type="button"
                    key={x.slug}
                    className={`pill small ${x.take ? "on" : ""}`}
                    aria-pressed={x.take}
                    onClick={() =>
                      setProposed(proposed.map((y, j) => (j === i ? { ...y, take: !y.take } : y)))
                    }
                  >
                    {x.name}
                    {x.minKg != null ? ` ${x.minKg}–${x.maxKg} kg` : ""}
                  </button>
                ))}
              </div>
              <div className="row">
                <button
                  type="button"
                  className="pill small"
                  onClick={() => {
                    const take = proposed.filter((x) => x.take && !has(x.slug));
                    setRows([...rows, ...take.map(({ take: _t, ...r }) => r)]);
                    setProposed(null);
                  }}
                >
                  Add the ticked ones
                </button>
                <button
                  type="button"
                  className="pill small ghost"
                  onClick={() => setProposed(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}
        {groups.map((g) => (
          <div key={g} className="stack">
            <span className="xs dim">{g}</span>
            <div className="row wrap">
              {kinds
                .filter((k) => k.group === g)
                .map((k) => (
                  <button
                    type="button"
                    key={k.slug}
                    className={`pill small ${has(k.slug) ? "on" : ""}`}
                    aria-pressed={has(k.slug)}
                    onClick={() => toggle(k.slug)}
                  >
                    {k.name}
                  </button>
                ))}
            </div>
          </div>
        ))}
        {rows.some((r) => r.stepKg != null) && (
          <div className="stack">
            <span className="xs dim">Weight ranges (kg: lightest, heaviest, step)</span>
            {rows
              .filter((r) => r.stepKg != null)
              .map((r) => (
                <div key={r.slug} className="row wrap kg-row">
                  <span className="small">{r.name}</span>
                  {(["minKg", "maxKg", "stepKg"] as const).map((k) => (
                    <input
                      key={k}
                      className="input amt"
                      type="number"
                      step="0.5"
                      min={0}
                      aria-label={`${r.name} ${k}`}
                      value={r[k] ?? ""}
                      onChange={(e) => setKg(r.slug, k, e.target.value)}
                    />
                  ))}
                </div>
              ))}
          </div>
        )}
        <div className="row wrap">
          <button
            type="button"
            className="btn"
            disabled={act.busy || !name.trim()}
            onClick={() =>
              act.run(async () => {
                const body = {
                  name: name.trim(),
                  kind,
                  isDefault,
                  equipment: rows.map(({ name: _n, ...r }) => r),
                };
                if (p) await patch(`/api/gym/places/${p.id}`, body);
                else await post("/api/gym/places", body);
                props.onDone();
              })
            }
          >
            Save
          </button>
          <button type="button" className="btn ghost" onClick={props.onDone}>
            Cancel
          </button>
          {p && (
            <button
              type="button"
              className="pill small bad-pill"
              disabled={act.busy}
              onClick={() =>
                confirm(`Delete ${p.name}? Its equipment list goes too.`) &&
                act.run(async () => {
                  await del(`/api/gym/places/${p.id}`);
                  props.onDone();
                })
              }
            >
              Delete
            </button>
          )}
        </div>
        {act.error && <div className="xs bad">{act.error}</div>}
      </div>
    </Card>
  );
}
