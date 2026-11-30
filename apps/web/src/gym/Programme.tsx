/** The programme: what it is, building a new one with the model, and earlier ones. */
import { useState } from "react";
import { post } from "../api";
import {
  Card,
  Empty,
  ErrorNote,
  ListStatus,
  ListTools,
  type SortOption,
  useAction,
  useGet,
  useList,
} from "../ui";
import type { Programme as P, Place, ProgrammeRow } from "./types";

const SORTS: SortOption<ProgrammeRow>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "goal", label: "Goal", server: "goal" },
];

const GOALS = [
  { id: "strength", label: "Strength", note: "heavy, low reps, long rest" },
  { id: "muscle", label: "Muscle", note: "moderate reps, 60–90 s rest" },
  { id: "endurance", label: "Endurance", note: "light, high reps, short rest" },
  { id: "general", label: "General fitness", note: "a bit of everything" },
];

export function Programme(props: { onExercise: (slug: string) => void }) {
  const [tick, setTick] = useState(0);
  const cur = useGet<{ programme: P | null }>("/api/gym/programme", tick);
  const list = useList<ProgrammeRow>("/api/gym/programmes", SORTS, {}, tick);
  const act = useAction();
  const p = cur.data?.programme;
  const refresh = () => setTick((t) => t + 1);
  return (
    <div className="grid vyayama-prog">
      <div className="stack">
        {cur.error && <ErrorNote onRetry={cur.reload}>{cur.error}</ErrorNote>}
        {p ? (
          <Card
            title={p.body.name}
            aside={
              <div className="row wrap">
                <span className="pill small">{p.goal}</span>
                <span className="pill small">week {p.week}</span>
                {p.deload && <span className="pill small wait-pill">deload week</span>}
              </div>
            }
          >
            <div className="small dim">
              {p.body.daysPerWeek} days a week · about {p.body.minutes} min
              {p.body.deloadEvery ? ` · a lighter week every ${p.body.deloadEvery}` : ""}
            </div>
            {p.body.notes && <p className="small">{p.body.notes}</p>}
            {p.body.progression && <p className="small dim">{p.body.progression}</p>}
            {p.body.dropped.length > 0 && (
              <div className="note soft small">
                Left out (not in the library, or not possible at the place):{" "}
                {p.body.dropped.join(", ")}
              </div>
            )}
            <div className="prog-days">
              {p.body.days.map((d, i) => (
                <div key={d.name} className={`prog-day ${i === p.nextDay ? "next" : ""}`}>
                  <div className="row between">
                    <strong>{d.name}</strong>
                    {i === p.nextDay && <span className="xs peach">next</span>}
                  </div>
                  {d.focus && <div className="xs dim">{d.focus}</div>}
                  <table className="prog-table">
                    <tbody>
                      {d.exercises.map((e, k) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: positional
                        <tr key={k}>
                          <td>
                            {e.group ? <span className="xs faint">{e.group} </span> : null}
                            <button
                              type="button"
                              className="ex-link"
                              onClick={() => props.onExercise(e.slug)}
                            >
                              {e.slug.replace(/-/g, " ")}
                            </button>
                          </td>
                          <td className="num">
                            {e.sets} × {e.seconds ? `${e.seconds} s` : String(e.reps ?? "")}
                          </td>
                          <td className="num faint">
                            {e.kg ? `${e.kg} kg` : ""}
                            {e.rpe ? ` RPE ${e.rpe}` : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </Card>
        ) : (
          cur.data && <Empty>No programme yet. Build one on the right.</Empty>
        )}
        <Card title="Earlier programmes">
          <ListTools list={list} sorts={SORTS} placeholder="Search programmes" />
          {list.rows && (
            <ListStatus
              n={list.rows.length}
              noun="programme"
              searched={list.searched}
              sortLabel={list.sort.label}
              empty="None yet."
            />
          )}
          <ul className="hist">
            {(list.rows ?? []).map((r) => (
              <li key={r.id} className="row between">
                <span>
                  {r.name}{" "}
                  <span className="xs faint">
                    {r.goal} · {r.createdAt.slice(0, 10)}
                  </span>
                </span>
                {r.active ? (
                  <span className="xs done">active</span>
                ) : (
                  <button
                    type="button"
                    className="pill small"
                    disabled={act.busy}
                    onClick={() =>
                      act.run(async () => {
                        await post(`/api/gym/programmes/${r.id}/activate`);
                        refresh();
                      })
                    }
                  >
                    Use this one
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Build onBuilt={refresh} />
    </div>
  );
}

function Build(props: { onBuilt: () => void }) {
  const places = useGet<Place[]>("/api/gym/places");
  const [open, setOpen] = useState(false);
  const [goal, setGoal] = useState("muscle");
  const [days, setDays] = useState(3);
  const [minutes, setMinutes] = useState(60);
  const [place, setPlace] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const act = useAction();
  const ps = places.data ?? [];
  const chosen = place ?? ps.find((p) => p.isDefault)?.id ?? null;
  return (
    <Card title="Build a programme">
      {!open ? (
        <>
          <div className="small dim">
            Sārathi asks the model for a programme from your goal, what it knows about you (injuries
            too), and the place's equipment. It replaces the active one; the old one stays below.
          </div>
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            Build a new programme
          </button>
        </>
      ) : (
        <div className="form">
          <span className="xs dim">Goal</span>
          <div className="row wrap">
            {GOALS.map((g) => (
              <button
                type="button"
                key={g.id}
                title={g.note}
                className={`pill small ${goal === g.id ? "on" : ""}`}
                aria-pressed={goal === g.id}
                onClick={() => setGoal(g.id)}
              >
                {g.label}
              </button>
            ))}
          </div>
          <div className="xs faint">{GOALS.find((g) => g.id === goal)?.note}</div>
          <span className="xs dim">Days a week</span>
          <div className="row wrap">
            {[2, 3, 4, 5, 6].map((n) => (
              <button
                type="button"
                key={n}
                className={`pill small ${days === n ? "on" : ""}`}
                onClick={() => setDays(n)}
              >
                {n}
              </button>
            ))}
          </div>
          <span className="xs dim">Minutes a session</span>
          <div className="row wrap">
            {[30, 45, 60, 75, 90].map((n) => (
              <button
                type="button"
                key={n}
                className={`pill small ${minutes === n ? "on" : ""}`}
                onClick={() => setMinutes(n)}
              >
                {n}
              </button>
            ))}
          </div>
          {ps.length > 0 && (
            <>
              <span className="xs dim">Where</span>
              <div className="row wrap">
                {ps.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className={`pill small ${chosen === p.id ? "on" : ""}`}
                    onClick={() => setPlace(p.id)}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </>
          )}
          <label className="field">
            Anything else (an injury, pain, what you want)
            <textarea
              className="input"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. my lower back gets sore after deadlifts"
            />
          </label>
          <div className="row wrap">
            <button
              type="button"
              className="btn"
              disabled={act.busy}
              onClick={() =>
                act.run(async () => {
                  await post("/api/gym/programme", {
                    goal,
                    daysPerWeek: days,
                    minutes,
                    ...(chosen != null ? { placeId: chosen } : {}),
                    ...(notes.trim() ? { notes: notes.trim() } : {}),
                  });
                  setOpen(false);
                  props.onBuilt();
                })
              }
            >
              {act.busy ? "Building… (a minute)" : "Build it"}
            </button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
          {act.error && <div className="xs bad">{act.error}</div>}
          <div className="xs faint">
            General, conservative training advice, not medical advice. If something hurts, see a
            doctor or physio first.
          </div>
        </div>
      )}
    </Card>
  );
}
