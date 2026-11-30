/** Itihāsa: the records. Sandhyā (tonight's review) and every evening before it. */
import { useState } from "react";
import { post, type Review, type TodayView } from "../api";
import { dayLabel } from "../format";
import {
  by,
  Card,
  Empty,
  ErrorNote,
  ListStatus,
  ListTools,
  PageHead,
  Scale,
  type SortOption,
  useAction,
  useGet,
  useList,
} from "../ui";

const SORTS: SortOption<Review>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "mood", label: "Mood, best first", server: "mood" },
  {
    id: "mood-asc",
    label: "Mood, lowest first",
    server: "newest",
    client: by<Review>((r) => r.mood, 1),
  },
  {
    id: "energy",
    label: "Energy, highest first",
    server: "newest",
    client: by<Review>((r) => (r.energy == null ? null : -r.energy), 1),
  },
];

const FILTERS = [
  { id: "all", label: "All" },
  { id: "closed", label: "Closed" },
  { id: "open", label: "Still open" },
];

export function Itihasa() {
  const [tick, setTick] = useState(0);
  const today = useGet<TodayView>("/api/today");
  const list = useList<Review>("/api/reviews", SORTS, {}, tick);
  const [closed, setClosed] = useState("all");
  const rows = list.rows?.filter((r) => closed === "all" || (closed === "closed") === !!r.closedAt);
  const day = today.data?.day;
  const mine = day ? list.rows?.find((r) => r.day === day) : undefined;

  return (
    <>
      <PageHead title="Itihāsa" sub="“so it was”: every evening, kept" />
      {today.error && <ErrorNote onRetry={today.reload}>{today.error}</ErrorNote>}
      <div className="grid itihasa">
        {day && list.data ? (
          <Sandhya day={day} existing={mine} onSaved={() => setTick((t) => t + 1)} />
        ) : (
          <Card title="Sandhyā">{null}</Card>
        )}
        <Card title="Evening reviews" className="f1">
          <ListTools
            list={list}
            sorts={SORTS}
            placeholder="Search reviews: wins, struggles, notes, a day (2026-11)"
          >
            <FilterSelect value={closed} onChange={setClosed} />
          </ListTools>
          {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
          {rows && (
            <ListStatus
              n={rows.length}
              noun="review"
              searched={list.searched}
              sortLabel={list.sort.label}
              filtered={closed !== "all"}
              empty="No evening reviews yet. Close today with Sandhyā, here or in Saṃvāda."
            />
          )}
          <div className="reviews">
            {rows?.map((r) => (
              <article key={r.id} className="review">
                <header className="row between">
                  <b>{dayLabel(r.day)}</b>
                  <span className="xs faint">
                    {r.mood != null && <>mood {r.mood}/5</>}
                    {r.mood != null && r.energy != null && " · "}
                    {r.energy != null && <>energy {r.energy}/5</>}
                    {!r.closedAt && <span className="wait"> · open</span>}
                    {!r.expensesLogged && <span className="wait"> · expenses not logged</span>}
                  </span>
                </header>
                {r.win && (
                  <p>
                    <span className="done">Win: </span>
                    {r.win}
                  </p>
                )}
                {r.struggle && (
                  <p>
                    <span className="wait">Struggle: </span>
                    {r.struggle}
                  </p>
                )}
                {r.note && <p className="dim">{r.note}</p>}
                {!r.win && !r.struggle && !r.note && (
                  <p className="xs faint">No words that evening.</p>
                )}
              </article>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}

function FilterSelect(props: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="select pill">
      <span className="faint">Show:</span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {FILTERS.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
      </select>
      <span aria-hidden className="faint">
        ▾
      </span>
    </label>
  );
}

function Sandhya(props: { day: string; existing: Review | undefined; onSaved: () => void }) {
  const e = props.existing;
  const [open, setOpen] = useState(false);
  const [mood, setMood] = useState<number | undefined>(e?.mood ?? undefined);
  const [energy, setEnergy] = useState<number | undefined>(e?.energy ?? undefined);
  const [win, setWin] = useState(e?.win ?? "");
  const [struggle, setStruggle] = useState(e?.struggle ?? "");
  const [note, setNote] = useState(e?.note ?? "");
  const act = useAction();
  const closed = !!e?.closedAt;

  const start = () => {
    setMood(e?.mood ?? undefined);
    setEnergy(e?.energy ?? undefined);
    setWin(e?.win ?? "");
    setStruggle(e?.struggle ?? "");
    setNote(e?.note ?? "");
    setOpen(true);
  };

  if (!open)
    return (
      <Card
        title={`Sandhyā · ${dayLabel(props.day)}`}
        aside={
          closed ? <span className="xs done">closed</span> : <span className="xs wait">open</span>
        }
      >
        {e && (e.win || e.struggle || e.note || e.mood || e.energy) ? (
          <div className="small sandhya-read">
            {(e.mood || e.energy) && (
              <div className="dim">
                {e.mood ? `mood ${e.mood}/5` : ""}
                {e.mood && e.energy ? " · " : ""}
                {e.energy ? `energy ${e.energy}/5` : ""}
              </div>
            )}
            {e.win && <p>Win: {e.win}</p>}
            {e.struggle && <p>Struggle: {e.struggle}</p>}
            {e.note && <p className="dim">{e.note}</p>}
          </div>
        ) : (
          <Empty>
            The day isn't closed yet. Five short answers close it, and Sārathi plans tomorrow from
            them.
          </Empty>
        )}
        <button type="button" className="btn" onClick={start}>
          {e ? "Edit tonight's Sandhyā" : "Close the day"}
        </button>
      </Card>
    );

  return (
    <Card title={`Sandhyā · ${dayLabel(props.day)}`}>
      <form
        className="form"
        onSubmit={(ev) => {
          ev.preventDefault();
          act
            .run(() =>
              post("/api/review", {
                day: props.day,
                ...(mood ? { mood } : {}),
                ...(energy ? { energy } : {}),
                ...(win.trim() ? { win: win.trim() } : {}),
                ...(struggle.trim() ? { struggle: struggle.trim() } : {}),
                ...(note.trim() ? { note: note.trim() } : {}),
              }),
            )
            .then((ok) => {
              if (ok) {
                setOpen(false);
                props.onSaved();
              }
            });
        }}
      >
        <Scale label="Mood" value={mood} onChange={setMood} low="low" high="bright" />
        <Scale label="Energy" value={energy} onChange={setEnergy} low="drained" high="full" />
        <label className="field">
          <span>The day's win</span>
          <textarea
            className="input"
            rows={2}
            maxLength={4000}
            value={win}
            onChange={(ev) => setWin(ev.target.value)}
          />
        </label>
        <label className="field">
          <span>What was hard</span>
          <textarea
            className="input"
            rows={2}
            maxLength={4000}
            value={struggle}
            onChange={(ev) => setStruggle(ev.target.value)}
          />
        </label>
        <label className="field">
          <span>Anything else</span>
          <textarea
            className="input"
            rows={2}
            maxLength={8000}
            value={note}
            onChange={(ev) => setNote(ev.target.value)}
          />
        </label>
        <div className="row">
          <button type="submit" className="btn" disabled={act.busy}>
            {act.busy ? "Closing…" : "Close the day"}
          </button>
          <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
            Cancel
          </button>
        </div>
        {act.error && <div className="xs bad">{act.error}</div>}
      </form>
    </Card>
  );
}
