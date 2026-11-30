/** The exercise library: search, sort and filters, and each exercise explained beside the mannequin. */

import { lazy, Suspense, useState } from "react";
import {
  Card,
  Empty,
  ErrorNote,
  ListStatus,
  ListTools,
  Select,
  type SortOption,
  useGet,
  useList,
} from "../ui";
import { type Catalog, type Exercise, label, type Place } from "./types";

// three.js loads only when an exercise is opened
const Mannequin = lazy(() => import("./Mannequin").then((m) => ({ default: m.Mannequin })));

const SORTS: SortOption<Exercise>[] = [
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "pattern", label: "Pattern", server: "pattern" },
  { id: "muscle", label: "Main muscle", server: "muscle" },
  { id: "equipment", label: "Equipment", server: "equipment" },
  { id: "compound", label: "Compound first", server: "compound" },
];

const any = { id: "", label: "Any" };

export function Library(props: { slug: string | null; onPick: (slug: string) => void }) {
  const cat = useGet<Catalog>("/api/gym/catalog");
  const places = useGet<Place[]>("/api/gym/places");
  const [muscle, setMuscle] = useState("");
  const [equipment, setEquipment] = useState("");
  const [pattern, setPattern] = useState("");
  const [place, setPlace] = useState("");
  const list = useList<Exercise>("/api/gym/exercises", SORTS, {
    muscle: muscle || undefined,
    equipment: equipment || undefined,
    pattern: pattern || undefined,
    place: place || undefined,
    fits: place ? "1" : undefined,
  });
  const rows = list.rows ?? [];
  const chosen = props.slug ?? rows[0]?.slug ?? null;
  const filtered = !!(muscle || equipment || pattern || place);
  return (
    <div className="grid vyayama-lib">
      <Card title="Exercises">
        <ListTools list={list} sorts={SORTS} placeholder="Search exercises, muscles, equipment">
          <Select
            label="Muscle"
            value={muscle}
            options={[any, ...(cat.data?.muscles ?? []).map((m) => ({ id: m, label: label(m) }))]}
            onChange={setMuscle}
          />
          <Select
            label="Equipment"
            value={equipment}
            options={[
              any,
              ...(cat.data?.equipment ?? []).map((e) => ({ id: e.slug, label: e.name })),
            ]}
            onChange={setEquipment}
          />
          <Select
            label="Pattern"
            value={pattern}
            options={[any, ...(cat.data?.patterns ?? []).map((p) => ({ id: p, label: p }))]}
            onChange={setPattern}
          />
          {(places.data?.length ?? 0) > 0 && (
            <Select
              label="Can do at"
              value={place}
              options={[
                { id: "", label: "Anywhere" },
                ...places.data!.map((p) => ({ id: String(p.id), label: p.name })),
              ]}
              onChange={setPlace}
            />
          )}
        </ListTools>
        {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
        {list.rows && (
          <ListStatus
            n={rows.length}
            noun="exercise"
            searched={list.searched}
            sortLabel={list.sort.label}
            filtered={filtered}
            empty="The library is empty: the daemon seeds it when it starts."
          />
        )}
        <ul className="ex-list">
          {rows.map((e) => (
            <li key={e.slug}>
              <button
                type="button"
                className={`ex-row ${e.slug === chosen ? "on" : ""}`}
                onClick={() => props.onPick(e.slug)}
              >
                <span>{e.name}</span>
                <span className="xs faint">
                  {e.pattern} · {e.muscles.slice(0, 2).map(label).join(", ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      {chosen ? <Detail slug={chosen} /> : <Empty>Pick an exercise to see how it's done.</Empty>}
    </div>
  );
}

export function Detail(props: { slug: string }) {
  const ex = useGet<Exercise>(`/api/gym/exercises/${props.slug}`);
  const e = ex.data;
  if (ex.error && !e) return <ErrorNote onRetry={ex.reload}>{ex.error}</ErrorNote>;
  if (!e) return <Card title="…">{null}</Card>;
  return (
    <Card
      title={e.name}
      aside={
        <div className="row wrap">
          <span className="pill small">{e.pattern}</span>
          <span className="pill small">{e.compound ? "compound" : "isolation"}</span>
          {e.tempo && <span className="pill small">tempo {e.tempo}</span>}
        </div>
      }
    >
      <div className="ex-detail">
        <div className="stack">
          <Suspense fallback={<div className="mannequin-view" style={{ height: 380 }} />}>
            <Mannequin
              animation={e.animation}
              pattern={e.pattern}
              equipment={e.equipment}
              muscles={e.muscles}
              tempo={e.tempo}
            />
          </Suspense>
          <div className="row wrap">
            {e.muscles.map((m, i) => (
              <span key={m} className={`pill small ${i === 0 ? "muscle-main" : "muscle"}`}>
                {label(m)}
              </span>
            ))}
          </div>
          <div className="xs faint">
            Needs: {e.equipment.map(label).join(", ")}
            {e.aka.length ? ` · also called ${e.aka.join(", ")}` : ""}
          </div>
        </div>
        <div className="stack ex-text">
          <section>
            <h3>Form cues</h3>
            <ul className="cues">
              {e.cues.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </section>
          <section>
            <h3>Setup</h3>
            <p>{e.setup}</p>
          </section>
          <section>
            <h3>Procedure</h3>
            <ol>
              {e.procedure.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </section>
          <section>
            <h3>Breathing</h3>
            <p>{e.breathing}</p>
          </section>
          <section>
            <h3>Common mistakes</h3>
            <ul>
              {e.mistakes.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </section>
          <section className="row wrap vary">
            <div>
              <h3>Easier</h3>
              <p>{e.easier}</p>
            </div>
            <div>
              <h3>Harder</h3>
              <p>{e.harder}</p>
            </div>
          </section>
          <p className="xs faint">
            General guidance, not medical advice. Stop if anything hurts, and ask a physio about an
            injury.
          </p>
        </div>
      </div>
    </Card>
  );
}
