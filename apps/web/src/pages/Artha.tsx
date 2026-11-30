/** Artha: the month's money, down to the day. */
import { useState } from "react";
import {
  type BudgetLine,
  del,
  type Expense,
  type Money,
  patch,
  post,
  type TodayView,
} from "../api";
import { addDays, cap, count, dayLabel, monthLabel, rupees, shortDay } from "../format";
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

const SORTS: SortOption<Expense>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "amount", label: "Amount, high to low", server: "amount" },
  { id: "amount-asc", label: "Amount, low to high", server: "amount-asc" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "category", label: "Category", server: "category" },
];

const RANGES = [
  { id: "month", label: "This month" },
  { id: "week", label: "Last 7 days" },
  { id: "all", label: "All time" },
];

const CONFIRMED = [
  { id: "all", label: "All" },
  { id: "no", label: "To confirm" },
  { id: "yes", label: "Confirmed" },
];

export function Artha() {
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const today = useGet<TodayView>("/api/today", tick);
  const money = useGet<Money>("/api/money", tick);
  const day = today.data?.day;
  const m = money.data;

  return (
    <>
      <PageHead title={`Artha${m ? ` · ${monthLabel(m.month)}` : ""}`} sub="money, down to the day">
        {day && (
          <span className="pill on">
            Day {Number(day.slice(8))} of {daysIn(day.slice(0, 7))}
          </span>
        )}
      </PageHead>
      {money.error && !m && <ErrorNote onRetry={money.reload}>{money.error}</ErrorNote>}
      {m && <Summary m={m} />}
      <div className="grid artha">
        {day ? (
          <Expenses day={day} tick={tick} onChange={refresh} categories={categoriesOf(m)} />
        ) : (
          <Card title="Expenses">{null}</Card>
        )}
        <div className="stack">
          {m && <Categories m={m} />}
          {m && day && <Budget m={m} day={day} onChange={refresh} />}
        </div>
      </div>
    </>
  );
}

function daysIn(month: string) {
  const [y, mo] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

function categoriesOf(m: Money | undefined): string[] {
  if (!m) return [];
  return [
    ...new Set([
      ...m.lines.filter((l) => l.kind === "flex").map((l) => l.category),
      ...m.byCategory.map((c) => c.category),
    ]),
  ].sort();
}

function Summary(props: { m: Money }) {
  const { m } = props;
  const t = m.today;
  const flexLeft = m.flex - m.spentMonth;
  return (
    <div className="kpis">
      <div className="card kpi">
        <h2>Income</h2>
        <div className="kpi-v">{rupees(m.income)}</div>
        <div className="small dim">
          {m.income ? `${m.lines.filter((l) => l.kind === "income").length} sources` : "not set"}
        </div>
      </div>
      <div className="card kpi">
        <h2>Fixed costs</h2>
        <div className="kpi-v">{rupees(m.fixed)}</div>
        <div className="small dim">
          {count(m.lines.filter((l) => l.kind === "fixed").length, "line")}
        </div>
      </div>
      <div className="card kpi">
        <h2>Flexible left</h2>
        <div className={`kpi-v ${flexLeft < 0 ? "bad" : ""}`}>{rupees(flexLeft)}</div>
        <div className="small dim">
          {rupees(m.spentMonth)} spent of {rupees(m.flex)}
        </div>
      </div>
      <div className="card kpi">
        <h2>Saving</h2>
        <div className="kpi-v">{rupees(m.saving)}</div>
        <div className="small dim">
          {m.income ? `${Math.round((m.saving / m.income) * 100)}% of income` : "planned"}
        </div>
      </div>
      <div className="card kpi">
        <h2>Today</h2>
        {t ? (
          <>
            <div className={`kpi-v ${t.left < 0 ? "bad" : ""}`}>{rupees(t.spentToday)}</div>
            <div className={`small ${t.left < 0 ? "bad" : "dim"}`}>
              of {rupees(t.allowance)} allowance ·{" "}
              {t.left < 0 ? `${rupees(-t.left)} over` : `${rupees(t.left)} left`}
            </div>
            <div className={`xs ${t.runsOutOn ? "wait" : "done"}`}>
              {t.runsOutOn
                ? `At this pace the budget runs out ${shortDay(t.runsOutOn)}`
                : "At this pace it lasts the month"}
            </div>
          </>
        ) : (
          <>
            <div className="kpi-v faint">–</div>
            <div className="small dim">set a flexible budget to get a daily allowance</div>
          </>
        )}
      </div>
    </div>
  );
}

function Categories(props: { m: Money }) {
  const rows = [...props.m.byCategory];
  for (const l of props.m.lines)
    if (l.kind === "flex" && !rows.some((r) => r.category === l.category))
      rows.push({ category: l.category, paise: 0, budget: l.amountPaise });
  rows.sort((a, b) => b.paise - a.paise || a.category.localeCompare(b.category));
  return (
    <Card title="Categories vs budget">
      {rows.length === 0 ? (
        <Empty>Nothing spent this month and no category budgets yet.</Empty>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Category</th>
              <th>Spent</th>
              <th>Budget</th>
              <th aria-label="share" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const tone =
                r.budget == null
                  ? undefined
                  : r.paise > r.budget
                    ? "bad"
                    : r.paise > r.budget * 0.9
                      ? "wait"
                      : undefined;
              return (
                <tr key={r.category}>
                  <td>{cap(r.category)}</td>
                  <td className={tone ?? ""}>{rupees(r.paise)}</td>
                  <td className="dim">{r.budget == null ? "–" : rupees(r.budget)}</td>
                  <td className="w-bar">
                    {r.budget ? (
                      <Bar
                        value={r.paise}
                        max={r.budget}
                        tone={tone === "bad" ? "bad" : undefined}
                      />
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Budget(props: { m: Money; day: string; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<BudgetLine["kind"]>("flex");
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const act = useAction();
  const month = props.day.slice(0, 7);
  const lines = props.m.lines;
  const fromOther = lines.length > 0 && lines[0]!.month !== month;
  const KINDS = [
    { id: "income", label: "Income" },
    { id: "fixed", label: "Fixed" },
    { id: "flex", label: "Flexible" },
    { id: "saving", label: "Saving" },
  ];
  return (
    <Card
      title="Budget lines"
      aside={
        !open && (
          <button type="button" className="pill small" onClick={() => setOpen(true)}>
            Set a line
          </button>
        )
      }
    >
      {fromOther && (
        <div className="xs faint">
          Carried from {monthLabel(lines[0]!.month)}: a line you set now is for {monthLabel(month)}.
        </div>
      )}
      {lines.length === 0 && !open && (
        <Empty>
          No budget yet. Set income, fixed costs and flexible budgets here, or tell Sārathi in
          Saṃvāda.
        </Empty>
      )}
      {lines.length > 0 && (
        <ul className="lines">
          {[...lines]
            .sort(
              (a, b) =>
                KINDS.findIndex((k) => k.id === a.kind) - KINDS.findIndex((k) => k.id === b.kind) ||
                a.category.localeCompare(b.category),
            )
            .map((l) => (
              <li key={l.id} className="row between small">
                <span>
                  <span className="faint">{KINDS.find((k) => k.id === l.kind)?.label}</span> ·{" "}
                  {cap(l.category)}
                </span>
                <span>{rupees(l.amountPaise)}</span>
              </li>
            ))}
        </ul>
      )}
      {open && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            const a = Number(amount);
            if (!category.trim() || !(a >= 0)) return;
            act
              .run(() => post("/api/budget", { month, kind, category: category.trim(), amount: a }))
              .then((ok) => {
                if (ok) {
                  setCategory("");
                  setAmount("");
                  setOpen(false);
                  props.onChange();
                }
              });
          }}
        >
          <div className="row wrap">
            <Select
              label="Kind"
              value={kind}
              options={KINDS}
              onChange={(v) => setKind(v as BudgetLine["kind"])}
            />
          </div>
          <div className="row wrap">
            <input
              className="input f1"
              required
              maxLength={40}
              placeholder="Category (food, rent, salary…)"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
            <input
              className="input amt"
              required
              type="number"
              min={0}
              step="1"
              inputMode="decimal"
              placeholder="₹ a month"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div className="row">
            <button type="submit" className="btn" disabled={act.busy}>
              Save line
            </button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
          {act.error && <div className="xs bad">{act.error}</div>}
        </form>
      )}
    </Card>
  );
}

function Expenses(props: {
  day: string;
  tick: number;
  onChange: () => void;
  categories: string[];
}) {
  const [range, setRange] = useState("month");
  const [category, setCategory] = useState("");
  const [confirmed, setConfirmed] = useState("all");
  const from =
    range === "month"
      ? `${props.day.slice(0, 7)}-01`
      : range === "week"
        ? addDays(props.day, -6)
        : undefined;
  const list = useList<Expense>(
    "/api/expenses",
    SORTS,
    { from, category: category || undefined },
    props.tick,
  );
  const rows = list.rows?.filter(
    (e) => confirmed === "all" || (confirmed === "yes") === e.confirmed,
  );
  const filtered = range !== "all" || !!category || confirmed !== "all";
  const [adding, setAdding] = useState(false);
  const total = rows?.reduce((s, e) => s + e.amountPaise, 0) ?? 0;
  const cats = [
    ...new Set([...props.categories, ...(list.rows ?? []).map((e) => e.category)]),
  ].sort();

  return (
    <Card
      title="Expenses"
      className="f1"
      aside={
        !adding && (
          <button type="button" className="pill small on" onClick={() => setAdding(true)}>
            + Add expense
          </button>
        )
      }
    >
      {adding && (
        <AddExpense
          day={props.day}
          categories={cats}
          onClose={() => setAdding(false)}
          onAdded={() => {
            props.onChange();
          }}
        />
      )}
      <ListTools list={list} sorts={SORTS} placeholder="Search expenses: category, note, source">
        <Select label="When" value={range} options={RANGES} onChange={setRange} />
        <Select
          label="Category"
          value={category}
          options={[{ id: "", label: "All" }, ...cats.map((c) => ({ id: c, label: cap(c) }))]}
          onChange={setCategory}
        />
        <Select label="Show" value={confirmed} options={CONFIRMED} onChange={setConfirmed} />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {rows && (
        <ListStatus
          n={rows.length}
          noun="expense"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={range !== "month" && filtered}
          empty={
            range === "month" && (category || confirmed !== "all")
              ? "No expenses this month with these filters."
              : "No expenses this month yet. Add one here, or tell Sārathi what you spent."
          }
        />
      )}
      {rows && rows.length > 0 && (
        <>
          <table className="expenses">
            <thead>
              <tr>
                <th>Day</th>
                <th>Category</th>
                <th>Note</th>
                <th className="num">Amount</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <ExpenseRow key={e.id} e={e} onChange={props.onChange} />
              ))}
            </tbody>
          </table>
          <div className="small dim total">Total shown: {rupees(total)}</div>
        </>
      )}
    </Card>
  );
}

function ExpenseRow(props: { e: Expense; onChange: () => void }) {
  const { e } = props;
  const act = useAction();
  const [sure, setSure] = useState(false);
  return (
    <tr className={e.confirmed ? "" : "unconfirmed"}>
      <td className="nowrap">{dayLabel(e.day)}</td>
      <td>{cap(e.category)}</td>
      <td className="dim">
        {e.note ?? ""}
        {e.source !== "manual" && <span className="xs faint"> · {e.source}</span>}
        {act.error && <div className="xs bad">{act.error}</div>}
      </td>
      <td className="num">{rupees(e.amountPaise)}</td>
      <td className="actions">
        <button
          type="button"
          className={`pill small ${e.confirmed ? "ghost" : "wait-pill"}`}
          disabled={act.busy}
          title={e.confirmed ? "Mark as not confirmed" : "Confirm this expense"}
          onClick={() =>
            act
              .run(() => patch(`/api/expenses/${e.id}`, { confirmed: !e.confirmed }))
              .then((ok) => ok && props.onChange())
          }
        >
          {e.confirmed ? "✓ confirmed" : "Confirm"}
        </button>
        {sure ? (
          <>
            <button
              type="button"
              className="pill small bad-pill"
              disabled={act.busy}
              onClick={() =>
                act.run(() => del(`/api/expenses/${e.id}`)).then((ok) => ok && props.onChange())
              }
            >
              Delete
            </button>
            <button type="button" className="pill small ghost" onClick={() => setSure(false)}>
              Keep
            </button>
          </>
        ) : (
          <button
            type="button"
            className="pill small ghost"
            aria-label={`Delete ${rupees(e.amountPaise)} ${e.category}`}
            onClick={() => setSure(true)}
          >
            ✕
          </button>
        )}
      </td>
    </tr>
  );
}

function AddExpense(props: {
  day: string;
  categories: string[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [note, setNote] = useState("");
  const [day, setDay] = useState(props.day);
  const act = useAction();
  return (
    <form
      className="form add-expense"
      onSubmit={(e) => {
        e.preventDefault();
        const a = Number(amount);
        if (!(a > 0) || !category.trim()) return;
        act
          .run(() =>
            post("/api/expenses", {
              amount: a,
              category: category.trim(),
              day,
              source: "manual",
              ...(note.trim() ? { note: note.trim() } : {}),
            }),
          )
          .then((ok) => {
            if (ok) {
              setAmount("");
              setNote("");
              props.onAdded();
            }
          });
      }}
    >
      <div className="row wrap">
        <input
          className="input amt"
          // biome-ignore lint/a11y/noAutofocus: the form opens on the user's click, ready to type
          autoFocus
          required
          type="number"
          min={0.01}
          step="0.01"
          inputMode="decimal"
          placeholder="₹ amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <input
          className="input f1"
          required
          list="artha-cats"
          maxLength={40}
          placeholder="Category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
        <datalist id="artha-cats">
          {props.categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <input
          className="input date"
          type="date"
          required
          max={props.day}
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </div>
      <input
        className="input"
        maxLength={400}
        placeholder="Note (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="row">
        <button type="submit" className="btn" disabled={act.busy}>
          Add
        </button>
        <button type="button" className="btn ghost" onClick={props.onClose}>
          Done
        </button>
        {act.error && <span className="xs bad">{act.error}</span>}
      </div>
    </form>
  );
}
