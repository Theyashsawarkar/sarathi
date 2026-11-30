/** Today's session: the plan, the set to log, the rest timer, and finishing. */
import { useEffect, useRef, useState } from "react";
import { post } from "../api";
import { Card, Empty, ErrorNote, Scale, useAction, useGet } from "../ui";
import {
  clock,
  type GymToday,
  type LogResult,
  type NextSet,
  type PlannedEx,
  type Rest,
  type SetDone,
} from "./types";

export function Today(props: { onProgramme: () => void; onExercise: (slug: string) => void }) {
  const [tick, setTick] = useState(0);
  const t = useGet<GymToday>("/api/gym/today", tick);
  const reload = () => setTick((x) => x + 1);
  const [note, setNote] = useState<string | null>(null);
  const d = t.data;
  if (t.error && !d) return <ErrorNote onRetry={t.reload}>{t.error}</ErrorNote>;
  if (!d) return <Card title="Today">{null}</Card>;
  if (!d.programme)
    return (
      <Empty>
        No programme yet. Build one from your goal and your place's equipment, and today's session
        shows here.{" "}
        <button type="button" className="pill small" onClick={props.onProgramme}>
          Build a programme
        </button>
      </Empty>
    );
  const w = d.workout;
  const done = w?.sets ?? [];
  const finished = !!w?.endedAt;
  return (
    <div className="grid vyayama-today">
      <div className="stack">
        <Card
          title={`${d.dayName ?? "Workout"} · week ${d.programme.week}`}
          aside={
            <div className="row wrap">
              {d.programme.deload && <span className="pill small wait-pill">Deload week</span>}
              <span
                className={`pill small ${d.readiness.level === "low" ? "wait-pill" : ""}`}
                title="From last night's sleep and yesterday's energy"
              >
                Readiness {d.readiness.level}
                {d.readiness.sleepH != null ? ` · ${d.readiness.sleepH} h sleep` : ""}
              </span>
            </div>
          }
        >
          <div className="small dim">
            {d.programme.name} · {d.programme.goal}
            {d.place ? ` · at ${d.place.name}` : ""} ·{" "}
            {d.karma ? (
              <span className={d.karma.status === "done" ? "done" : ""}>
                on today's plan as “{d.karma.title}”{d.karma.status === "done" ? " ✓" : ""}
              </span>
            ) : (
              <span className="faint">not on today's plan (it still logs)</span>
            )}
          </div>
          {d.readiness.level === "low" && (
            <div className="note wait small">
              Short on sleep or energy: rest is a little longer today; keep each set a point under
              its target RPE, or stop early. Pain is a reason to stop.
            </div>
          )}
          {d.programme.askInjuries && (
            <div className="note soft small">
              Any injury or pain Sārathi should know about? Tell it in Saṃvāda and the next
              programme works around it.
            </div>
          )}
          <SessionList session={d.session} done={done} onExercise={props.onExercise} />
        </Card>
      </div>
      <div className="stack">
        {finished ? (
          <Card title="Done">
            <div className="note done">
              Finished: {done.length} sets
              {w?.feel ? `, felt ${w.feel}/5` : ""}. {d.karma ? "The karma is ticked." : ""}
            </div>
          </Card>
        ) : (
          <Logger
            today={d}
            onLogged={(r) => {
              setNote(r.why ?? r.learnt);
              reload();
            }}
            onChange={reload}
          />
        )}
        {note && !finished && <div className="note soft small">{note}</div>}
        {w && !finished && done.length > 0 && <Finish workoutId={w.id} onDone={reload} />}
      </div>
    </div>
  );
}

function SessionList(props: {
  session: PlannedEx[];
  done: SetDone[];
  onExercise: (slug: string) => void;
}) {
  if (!props.session.length)
    return <Empty>This day has nothing your place's equipment can do. Check the programme.</Empty>;
  return (
    <ol className="session">
      {props.session.map((e, i) => {
        const mine = props.done.filter((s) => s.slug === e.slug);
        const grouped = e.group && props.session[i - 1]?.group === e.group;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: an exercise can come twice in a day
          <li key={`${e.slug}-${i}`} className={grouped ? "in-group" : ""}>
            <div className="row between">
              <button type="button" className="ex-link" onClick={() => props.onExercise(e.slug)}>
                {e.group && <span className="pill small">Superset {e.group}</span>} {e.name}
              </button>
              <span className="xs faint">
                {e.tempo ? `tempo ${e.tempo} · ` : ""}rest {clock(e.sets[0]?.restS ?? 0)}
              </span>
            </div>
            <div className="sets">
              {e.sets.map((s, k) => {
                const got = mine.find((m) => m.idx === k);
                const what = e.timed ? `${s.seconds ?? 30} s` : `${s.reps ?? "?"}`;
                return (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: sets are positional
                    key={k}
                    className={`set-chip ${got ? "got" : ""}`}
                    title={got ? `planned ${what}${s.kg ? ` @ ${s.kg} kg` : ""}` : undefined}
                  >
                    {got
                      ? `${got.reps ?? got.seconds ?? "–"}${got.kg ? ` × ${got.kg}` : ""}${got.rpe ? ` @${got.rpe}` : ""}`
                      : `${what}${s.kg ? ` × ${s.kg}` : ""}${s.rpe ? ` @${s.rpe}` : ""}`}
                  </span>
                );
              })}
            </div>
            {e.why && <div className="xs peach">{e.why}</div>}
          </li>
        );
      })}
    </ol>
  );
}

// ---------- sound and the rest timer ----------

let audio: AudioContext | null = null;
function beep(freq = 880, ms = 160) {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + ms / 1000);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + ms / 1000 + 0.05);
    navigator.vibrate?.(ms);
  } catch {}
}

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function RestTimer(props: { rest: Rest; next: NextSet | null; onChange: () => void }) {
  const ends = Date.parse(props.rest.endsAt);
  const total = Math.max(1, props.rest.restS);
  const [live, setLive] = useState(true);
  const now = useNow(live);
  const left = Math.max(0, (ends - now) / 1000);
  const act = useAction();
  const fired = useRef({ ten: false, zero: false, ends });
  if (fired.current.ends !== ends) fired.current = { ten: left <= 10, zero: left <= 0, ends };
  useEffect(() => {
    if (left <= 10 && left > 0 && !fired.current.ten) {
      fired.current.ten = true;
      beep(660, 140);
    }
    if (left <= 0 && !fired.current.zero) {
      fired.current.zero = true;
      beep(990, 420);
      setLive(false);
    }
  }, [left]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new rest (ends) restarts the clock
  useEffect(() => setLive(true), [ends]);
  const adjust = (kind: "+15" | "-15" | "skip") =>
    act.run(async () => {
      await post(`/api/gym/sets/${props.rest.setId}/rest`, { kind });
      props.onChange();
    });
  const r = 92;
  const c = 2 * Math.PI * r;
  const frac = Math.min(1, left / total);
  return (
    <div className="rest">
      <svg viewBox="0 0 220 220" className="rest-ring" aria-hidden>
        <circle cx="110" cy="110" r={r} className="track" />
        <circle
          cx="110"
          cy="110"
          r={r}
          className={`fill ${left <= 10 ? "soon" : ""}`}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          transform="rotate(-90 110 110)"
        />
      </svg>
      <div className="rest-mid">
        <div className="xs dim">{left > 0 ? "Rest" : "Go"}</div>
        <div className={`rest-time ${left <= 10 && left > 0 ? "wait" : left <= 0 ? "done" : ""}`}>
          {clock(Math.ceil(left))}
        </div>
      </div>
      <div className="row wrap rest-buttons">
        <button type="button" className="pill" disabled={act.busy} onClick={() => adjust("-15")}>
          −15 s
        </button>
        <button type="button" className="pill" disabled={act.busy} onClick={() => adjust("+15")}>
          +15 s
        </button>
        <button
          type="button"
          className="pill"
          disabled={act.busy || left <= 0}
          onClick={() => adjust("skip")}
        >
          Skip
        </button>
      </div>
      {props.next && (
        <div className="small dim">
          Next: <span className="ink">{props.next.name}</span>, set {props.next.idx + 1} of{" "}
          {props.next.of}:{" "}
          {props.next.set.seconds ? `${props.next.set.seconds} s` : `${props.next.set.reps} reps`}
          {props.next.set.kg ? ` × ${props.next.set.kg} kg` : ""}
        </div>
      )}
      {act.error && <div className="xs bad">{act.error}</div>}
    </div>
  );
}

// ---------- logging a set ----------

function Stepper(props: {
  label: string;
  value: number | null;
  step: number;
  min?: number;
  unit?: string;
  onChange: (v: number | null) => void;
}) {
  const v = props.value ?? 0;
  return (
    <div className="stepper">
      <span className="xs dim">{props.label}</span>
      <div className="row">
        <button
          type="button"
          className="pill small"
          aria-label={`Less ${props.label}`}
          onClick={() =>
            props.onChange(Math.max(props.min ?? 0, Math.round((v - props.step) * 100) / 100))
          }
        >
          −
        </button>
        <span className="stepper-v">
          {props.value ?? "–"}
          {props.unit && props.value != null ? <span className="xs dim"> {props.unit}</span> : null}
        </span>
        <button
          type="button"
          className="pill small"
          aria-label={`More ${props.label}`}
          onClick={() => props.onChange(Math.round((v + props.step) * 100) / 100)}
        >
          +
        </button>
      </div>
    </div>
  );
}

function Logger(props: {
  today: GymToday;
  onLogged: (r: LogResult) => void;
  onChange: () => void;
}) {
  const w = props.today.workout;
  const session = props.today.session;
  const next: NextSet | null =
    w?.next ??
    (w
      ? null
      : session[0]
        ? {
            slug: session[0].slug,
            name: session[0].name,
            idx: 0,
            of: session[0].sets.length,
            group: session[0].group,
            set: session[0].sets[0]!,
          }
        : null);
  const [reps, setReps] = useState<number | null>(null);
  const [kg, setKg] = useState<number | null>(null);
  const [secs, setSecs] = useState<number | null>(null);
  const [rpe, setRpe] = useState<number | null>(null);
  const key = next ? `${next.slug}#${next.idx}#${next.set.kg}` : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: refill when the next set changes
  useEffect(() => {
    setReps(next?.set.reps ?? null);
    setKg(next?.set.kg ?? null);
    setSecs(next?.set.seconds ?? null);
    setRpe(null);
  }, [key]);
  const act = useAction();
  const ex = session.find((e) => e.slug === next?.slug);
  const timed = ex?.timed ?? false;
  const rest = w?.rest && Date.parse(w.rest.endsAt) > Date.now() - 1000 ? w.rest : null;
  return (
    <>
      {rest && w && (
        <Card title="Rest">
          <RestTimer rest={rest} next={w.next} onChange={props.onChange} />
        </Card>
      )}
      <Card title={next ? `Next: ${next.name}` : "All sets done"}>
        {next ? (
          <>
            <div className="small dim">
              Set {next.idx + 1} of {next.of}
              {next.set.rpe ? ` · target RPE ${next.set.rpe}` : ""}
              {ex?.tempo ? ` · tempo ${ex.tempo}` : ""}
            </div>
            {ex && ex.cues.length > 0 && (
              <ul className="cues">
                {ex.cues.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
            <div className="row wrap">
              {timed ? (
                <Stepper
                  label="Seconds"
                  value={secs}
                  step={5}
                  min={5}
                  unit="s"
                  onChange={setSecs}
                />
              ) : (
                <Stepper label="Reps" value={reps} step={1} min={0} onChange={setReps} />
              )}
              {(next.set.kg != null || kg != null) && (
                <Stepper label="Weight" value={kg} step={2.5} min={0} unit="kg" onChange={setKg} />
              )}
            </div>
            <div className="rpe">
              <span className="xs dim">How hard (RPE)</span>
              <div className="row wrap">
                {[6, 7, 8, 9, 10].map((n) => (
                  <button
                    type="button"
                    key={n}
                    className={`pill small ${rpe === n ? "on" : ""}`}
                    aria-pressed={rpe === n}
                    onClick={() => setRpe(rpe === n ? null : n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              className="btn"
              disabled={act.busy}
              onClick={() =>
                act.run(async () => {
                  const r = await post<LogResult>("/api/gym/sets", {
                    ...(w ? { workoutId: w.id } : {}),
                    exercise: next.slug,
                    idx: next.idx,
                    ...(timed ? { seconds: secs } : { reps }),
                    ...(kg != null ? { kg } : {}),
                    ...(rpe != null ? { rpe } : {}),
                  });
                  if (r.rest) beep(520, 90);
                  props.onLogged(r);
                })
              }
            >
              {act.busy ? "Saving…" : "Done set"}
            </button>
            {act.error && <div className="xs bad">{act.error}</div>}
          </>
        ) : (
          <div className="small dim">Every planned set is logged. Finish when you're ready.</div>
        )}
      </Card>
    </>
  );
}

function Finish(props: { workoutId: number; onDone: () => void }) {
  const [feel, setFeel] = useState<number | undefined>();
  const [note, setNote] = useState("");
  const [writing, setWriting] = useState(false);
  const act = useAction();
  return (
    <Card title="Finish the workout">
      <Scale label="How did it feel?" value={feel} onChange={setFeel} low="rough" high="strong" />
      {writing ? (
        <textarea
          className="input"
          rows={2}
          value={note}
          placeholder="A note (optional)"
          onChange={(e) => setNote(e.target.value)}
        />
      ) : (
        <button type="button" className="pill small ghost" onClick={() => setWriting(true)}>
          Add a note
        </button>
      )}
      <button
        type="button"
        className="btn"
        disabled={act.busy}
        onClick={() =>
          act.run(async () => {
            await post("/api/gym/finish", {
              workoutId: props.workoutId,
              ...(feel ? { feel } : {}),
              ...(note.trim() ? { note: note.trim() } : {}),
            });
            props.onDone();
          })
        }
      >
        Finish
      </button>
      {act.error && <div className="xs bad">{act.error}</div>}
    </Card>
  );
}
