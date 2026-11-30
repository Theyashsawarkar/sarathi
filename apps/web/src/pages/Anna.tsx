/** Anna: food. Today's meals against the target, quick logging by words or photo, and the history. */
import { useState } from "react";
import { del, patch, post } from "../api";
import { addDays, cap, dayLabel, shortDay } from "../format";
import {
  Bar,
  Card,
  Empty,
  ErrorNote,
  ListStatus,
  ListTools,
  PageHead,
  Select,
  type SortOption,
  useAction,
  useGet,
  useList,
} from "../ui";
import { PhotoButton } from "./Rupa";

interface Meal {
  id: number;
  day: string;
  at: string;
  slot: string | null;
  text: string;
  kcal: number | null;
  proteinG: number | null;
  source: string;
  confirmed: boolean;
  photoUrl: string | null;
  createdAt: string;
}
interface Dish {
  name: string;
  serving: string;
  kcal: number;
  proteinG: number;
  diet: string;
}
interface Body {
  sex?: "male" | "female";
  age?: number;
  heightCm?: number;
  weightKg?: number;
  goalKg?: number | null;
  activity?: string;
  goal?: string;
  diet?: string;
}
interface FoodDay {
  day: string;
  meals: Meal[];
  totals: { kcal: number; proteinG: number; count: number };
  body: Body;
  target: { kcal: number; proteinG: number; bmr: number; maintenance: number } | null;
  missing: string[];
  note: string;
  left: { kcal: number; proteinG: number } | null;
  suggestions: Dish[];
}
interface DayTotal {
  day: string;
  kcal: number;
  proteinG: number;
  count: number;
}

const SLOTS = ["breakfast", "lunch", "snack", "dinner"];
const SORTS: SortOption<Meal>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "protein", label: "Most protein", server: "protein" },
  { id: "kcal", label: "Most calories", server: "kcal" },
];

export function Anna() {
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const d = useGet<FoodDay>("/api/food/day", tick);
  const v = d.data;
  return (
    <>
      <PageHead title="Anna" sub="food: enough protein, steady energy">
        {v?.target && (
          <span className="pill">
            {v.target.kcal} kcal · {v.target.proteinG} g protein
          </span>
        )}
      </PageHead>
      {d.error && !v && <ErrorNote onRetry={d.reload}>{d.error}</ErrorNote>}
      {v && (
        <div className="grid rupa">
          <div className="stack">
            <Totals v={v} />
            <LogMeal onLogged={refresh} />
            <Today v={v} onChange={refresh} />
          </div>
          <div className="stack">
            <Ideas v={v} />
            <BodyCard v={v} onChange={refresh} />
            <History tick={tick} />
          </div>
        </div>
      )}
      {v && <AllMeals tick={tick} today={v.day} onChange={refresh} />}
    </>
  );
}

function Totals(props: { v: FoodDay }) {
  const { totals, target, left } = props.v;
  return (
    <div className="kpis two-up">
      <div className="card kpi">
        <h2>Protein</h2>
        <div className="kpi-v">
          {totals.proteinG}
          <span className="small dim"> g{target ? ` of ${target.proteinG}` : ""}</span>
        </div>
        {target && (
          <Bar
            value={totals.proteinG}
            max={target.proteinG}
            tone={left && left.proteinG <= 0 ? "done" : undefined}
          />
        )}
        {left && (
          <div className={`xs ${left.proteinG <= 0 ? "done" : "dim"}`}>
            {left.proteinG <= 0 ? "Protein done for today" : `${left.proteinG} g to go`}
          </div>
        )}
      </div>
      <div className="card kpi">
        <h2>Calories</h2>
        <div className="kpi-v">
          {totals.kcal}
          <span className="small dim">{target ? ` of ${target.kcal}` : " kcal"}</span>
        </div>
        {target && (
          <Bar
            value={totals.kcal}
            max={target.kcal}
            tone={left && left.kcal < 0 ? "bad" : undefined}
          />
        )}
        {left && (
          <div className={`xs ${left.kcal < 0 ? "bad" : "dim"}`}>
            {left.kcal < 0 ? `${-left.kcal} over` : `${left.kcal} left`}
          </div>
        )}
      </div>
    </div>
  );
}

function LogMeal(props: { onLogged: () => void }) {
  const [text, setText] = useState("");
  const [slot, setSlot] = useState("");
  const act = useAction();
  return (
    <Card
      title="Log a meal"
      aside={
        <PhotoButton
          label="By photo"
          busy={act.busy}
          onPick={(dataUrl) =>
            act
              .run(() => post("/api/food/meals", { dataUrl, ...(slot ? { slot } : {}) }))
              .then((ok) => ok && props.onLogged())
          }
        />
      }
    >
      <form
        className="row wrap"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          act
            .run(() => post("/api/food/meals", { text: text.trim(), ...(slot ? { slot } : {}) }))
            .then((ok) => ok && (setText(""), props.onLogged()));
        }}
      >
        <input
          className="input f1"
          maxLength={200}
          placeholder="What you ate (3 roti, dal, curd)"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Select
          label="Meal"
          value={slot}
          options={[
            { id: "", label: "by the time" },
            ...SLOTS.map((s) => ({ id: s, label: cap(s) })),
          ]}
          onChange={setSlot}
        />
        <button type="submit" className="btn" disabled={act.busy || !text.trim()}>
          {act.busy ? "Logging…" : "Log"}
        </button>
      </form>
      <div className="xs faint">Estimates are rough: correct the numbers when you know them.</div>
      {act.error && <div className="xs bad">{act.error}</div>}
    </Card>
  );
}

function MealRow(props: { m: Meal; onChange: () => void; showDay?: boolean }) {
  const { m } = props;
  const [editing, setEditing] = useState(false);
  const [kcal, setKcal] = useState(String(m.kcal ?? ""));
  const [protein, setProtein] = useState(String(m.proteinG ?? ""));
  const act = useAction();
  return (
    <li className="meal">
      <div className="row between">
        <span className="row">
          {m.photoUrl && (
            <img className="meal-thumb" src={m.photoUrl} alt={m.text} loading="lazy" />
          )}
          <span className="small">
            <span className="faint">
              {props.showDay ? `${shortDay(m.day)} · ` : ""}
              {cap(m.slot ?? "meal")} ·{" "}
            </span>
            {m.text}
          </span>
        </span>
        <span className="row">
          <span className="small nowrap">
            {m.kcal ?? "?"} kcal · {m.proteinG ?? "?"} g
          </span>
          {!m.confirmed && <span className="pill small wait-pill">estimate</span>}
          {!editing && (
            <button type="button" className="pill small ghost" onClick={() => setEditing(true)}>
              Correct
            </button>
          )}
        </span>
      </div>
      {editing && (
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault();
            act
              .run(() =>
                patch(`/api/food/meals/${m.id}`, {
                  kcal: kcal ? Math.round(Number(kcal)) : null,
                  proteinG: protein ? Number(protein) : null,
                }),
              )
              .then((ok) => ok && (setEditing(false), props.onChange()));
          }}
        >
          <input
            className="input amt"
            type="number"
            min={0}
            placeholder="kcal"
            value={kcal}
            onChange={(e) => setKcal(e.target.value)}
          />
          <input
            className="input amt"
            type="number"
            min={0}
            step="0.1"
            placeholder="protein g"
            value={protein}
            onChange={(e) => setProtein(e.target.value)}
          />
          <button type="submit" className="pill small on" disabled={act.busy}>
            Save
          </button>
          <button type="button" className="pill small ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="pill small bad-pill"
            onClick={() =>
              confirm(`Delete “${m.text}”?`) &&
              act.run(() => del(`/api/food/meals/${m.id}`)).then((ok) => ok && props.onChange())
            }
          >
            Delete
          </button>
        </form>
      )}
      {act.error && <div className="xs bad">{act.error}</div>}
    </li>
  );
}

function Today(props: { v: FoodDay; onChange: () => void }) {
  return (
    <Card title={`Today · ${dayLabel(props.v.day)}`}>
      {props.v.meals.length === 0 ? (
        <Empty>
          Nothing logged today. Type it above, send a photo, or tell Sārathi in Saṃvāda.
        </Empty>
      ) : (
        <ul className="lines">
          {props.v.meals.map((m) => (
            <MealRow key={m.id} m={m} onChange={props.onChange} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function Ideas(props: { v: FoodDay }) {
  return (
    <Card title="Simple meals that fit">
      <ul className="lines">
        {props.v.suggestions.map((d) => (
          <li key={d.name} className="row between small">
            <span>
              {d.name} <span className="faint">· {d.serving}</span>
            </span>
            <span className="dim nowrap">
              {d.proteinG} g · {d.kcal} kcal
            </span>
          </li>
        ))}
      </ul>
      <div className="xs faint">{props.v.note}</div>
    </Card>
  );
}

function BodyCard(props: { v: FoodDay; onChange: () => void }) {
  const b = props.v.body;
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Record<string, string>>({});
  const act = useAction();
  const val = (k: keyof Body) => f[k] ?? (b[k] != null ? String(b[k]) : "");
  const set = (k: keyof Body) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const num = (k: keyof Body) => (val(k).trim() ? Number(val(k)) : undefined);
  return (
    <Card
      title="Your numbers"
      aside={
        !open && (
          <button type="button" className="pill small" onClick={() => setOpen(true)}>
            {props.v.target ? "Change" : "Set them"}
          </button>
        )
      }
    >
      {!open && props.v.target && (
        <div className="small dim">
          {[
            b.sex,
            b.age ? `${b.age} y` : null,
            b.heightCm ? `${b.heightCm} cm` : null,
            b.weightKg ? `${b.weightKg} kg` : null,
            b.goal ? `goal: ${b.goal}` : null,
            b.diet,
          ]
            .filter(Boolean)
            .join(" · ")}
          <div className="xs faint">
            Resting {props.v.target.bmr} kcal, maintenance {props.v.target.maintenance} kcal
            (Mifflin–St Jeor).
          </div>
        </div>
      )}
      {!open && !props.v.target && (
        <Empty>Add sex, age, height and weight to get a calorie and protein target.</Empty>
      )}
      {open && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            act
              .run(() =>
                post("/api/food/body", {
                  ...(val("sex") ? { sex: val("sex") } : {}),
                  ...(num("age") ? { age: num("age") } : {}),
                  ...(num("heightCm") ? { heightCm: num("heightCm") } : {}),
                  ...(num("weightKg") ? { weightKg: num("weightKg") } : {}),
                  ...(num("goalKg") ? { goalKg: num("goalKg") } : {}),
                  ...(val("activity") ? { activity: val("activity") } : {}),
                  ...(val("goal") ? { goal: val("goal") } : {}),
                  ...(val("diet") ? { diet: val("diet") } : {}),
                }),
              )
              .then((ok) => ok && (setOpen(false), props.onChange()));
          }}
        >
          <div className="row wrap">
            <Select
              label="Sex"
              value={val("sex")}
              options={[
                { id: "", label: "–" },
                { id: "male", label: "Male" },
                { id: "female", label: "Female" },
              ]}
              onChange={set("sex")}
            />
            <Select
              label="Diet"
              value={val("diet")}
              options={[
                { id: "", label: "–" },
                { id: "veg", label: "Veg" },
                { id: "egg", label: "Egg" },
                { id: "nonveg", label: "Non-veg" },
              ]}
              onChange={set("diet")}
            />
          </div>
          <div className="row wrap">
            <input
              className="input amt"
              type="number"
              placeholder="Age"
              value={val("age")}
              onChange={(e) => set("age")(e.target.value)}
            />
            <input
              className="input amt"
              type="number"
              placeholder="Height cm"
              value={val("heightCm")}
              onChange={(e) => set("heightCm")(e.target.value)}
            />
            <input
              className="input amt"
              type="number"
              step="0.1"
              placeholder="Weight kg"
              value={val("weightKg")}
              onChange={(e) => set("weightKg")(e.target.value)}
            />
            <input
              className="input amt"
              type="number"
              step="0.1"
              placeholder="Goal kg"
              value={val("goalKg")}
              onChange={(e) => set("goalKg")(e.target.value)}
            />
          </div>
          <div className="row wrap">
            <Select
              label="Activity"
              value={val("activity")}
              options={[
                { id: "", label: "–" },
                ...["sedentary", "light", "moderate", "active", "very"].map((x) => ({
                  id: x,
                  label: cap(x),
                })),
              ]}
              onChange={set("activity")}
            />
            <Select
              label="Goal"
              value={val("goal")}
              options={[
                { id: "", label: "–" },
                { id: "lose", label: "Lose" },
                { id: "keep", label: "Keep" },
                { id: "gain", label: "Gain" },
              ]}
              onChange={set("goal")}
            />
          </div>
          <div className="row">
            <button type="submit" className="btn" disabled={act.busy}>
              Save
            </button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
          {act.error && <div className="xs bad">{act.error}</div>}
        </form>
      )}
      <div className="xs faint">{props.v.note}</div>
    </Card>
  );
}

function History(props: { tick: number }) {
  const h = useGet<DayTotal[]>("/api/food/history?days=14", props.tick);
  const max = Math.max(1, ...(h.data ?? []).map((d) => d.proteinG));
  return (
    <Card title="Last 14 days">
      {h.data && h.data.length === 0 && <Empty>No meals logged in the last 14 days.</Empty>}
      {h.data && h.data.length > 0 && (
        <ul className="lines">
          {h.data.map((d) => (
            <li key={d.day} className="hist-row small">
              <span className="faint nowrap">{shortDay(d.day)}</span>
              <Bar value={d.proteinG} max={max} />
              <span className="nowrap">
                {d.proteinG} g · {d.kcal} kcal
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AllMeals(props: { tick: number; today: string; onChange: () => void }) {
  const [range, setRange] = useState("week");
  const [slot, setSlot] = useState("");
  const from =
    range === "week"
      ? addDays(props.today, -6)
      : range === "month"
        ? addDays(props.today, -29)
        : undefined;
  const list = useList<Meal>(
    "/api/food/meals",
    SORTS,
    { from, slot: slot || undefined },
    props.tick,
  );
  return (
    <Card title="All meals">
      <ListTools list={list} sorts={SORTS} placeholder="Search meals: dish, meal, source">
        <Select
          label="When"
          value={range}
          options={[
            { id: "week", label: "Last 7 days" },
            { id: "month", label: "Last 30 days" },
            { id: "all", label: "All time" },
          ]}
          onChange={setRange}
        />
        <Select
          label="Meal"
          value={slot}
          options={[{ id: "", label: "All" }, ...SLOTS.map((s) => ({ id: s, label: cap(s) }))]}
          onChange={setSlot}
        />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {list.rows && (
        <ListStatus
          n={list.rows.length}
          noun="meal"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={range !== "all" || !!slot}
          empty="No meals yet."
        />
      )}
      {list.rows && list.rows.length > 0 && (
        <ul className="lines">
          {list.rows.map((m) => (
            <MealRow key={m.id} m={m} onChange={props.onChange} showDay />
          ))}
        </ul>
      )}
    </Card>
  );
}
