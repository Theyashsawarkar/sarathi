/** Artha: today's allowance, the month down to each category, and the month's expenses. */
import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { localDay, rupees } from "../core/logic";
import { useGet, useToday } from "../core/sync";
import { Bar, Card, Empty, H, ListTools, Note, Screen } from "../ui/kit";
import { AddExpense, type Expense, ExpenseRow, SORTS, type Sort, sortExpenses } from "../ui/money";
import { type Palette, useTheme } from "../ui/theme";

interface Money {
  month: string;
  income: number;
  fixed: number;
  saving: number;
  flex: number;
  spentMonth: number;
  byCategory: { category: string; paise: number; budget: number | null }[];
  today: {
    allowance: number;
    spentToday: number;
    left: number;
    monthLeft: number;
    runsOutOn: string | null;
  } | null;
}

export default function Artha() {
  const t = useTheme();
  const { today } = useToday();
  const day = today?.day ?? localDay();
  const [tick, setTick] = useState(0);
  const money = useGet<Money>("/api/money", [tick]);
  const list = useGet<Expense[]>(`/api/expenses?from=${day.slice(0, 7)}-01&to=${day}`, [tick]);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const rows = useMemo(() => sortExpenses(list.data ?? [], q, sort), [list.data, q, sort]);
  const m = money.data;
  const reload = () => setTick((n) => n + 1);
  const month = new Date(`${day}T12:00:00`).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });

  return (
    <Screen title="Artha" sub={month} onRefresh={reload} refreshing={money.loading}>
      {money.error ? <Note t={t} text={money.error} /> : null}
      {m?.today ? (
        <Card tone={m.today.left < 0 ? "red" : undefined}>
          <H t={t}>Left for today</H>
          <Text
            style={{ color: m.today.left < 0 ? t.red : t.ink, fontSize: 34, fontWeight: "700" }}
          >
            {rupees(m.today.left)}
          </Text>
          <Bar
            t={t}
            value={m.today.spentToday / Math.max(1, m.today.allowance)}
            tone={
              m.today.left < 0
                ? "red"
                : m.today.spentToday > m.today.allowance * 0.8
                  ? "yellow"
                  : undefined
            }
          />
          <Text style={{ color: t.dim, fontSize: 13 }}>
            {rupees(m.today.spentToday)} spent of today's {rupees(m.today.allowance)}
          </Text>
          {m.today.runsOutOn ? (
            <Text style={{ color: t.yellow, fontSize: 13 }}>
              At this pace the month's money runs out on {m.today.runsOutOn.slice(8)}.
            </Text>
          ) : null}
        </Card>
      ) : m ? (
        <Card>
          <Empty
            t={t}
            text="No budget for this month yet: set one on the dashboard (Artha) or tell Saṃvāda."
          />
        </Card>
      ) : null}

      {m ? (
        <Card>
          <H t={t}>The month</H>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Tile t={t} label="Income" value={rupees(m.income)} />
            <Tile t={t} label="Fixed" value={rupees(m.fixed)} />
            <Tile t={t} label="Saving" value={rupees(m.saving)} />
            <Tile t={t} label="Spent" value={`${rupees(m.spentMonth)} / ${rupees(m.flex)}`} />
          </View>
          {m.byCategory.map((c) => (
            <View key={c.category} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ color: t.ink, fontSize: 14 }}>{c.category}</Text>
                <Text
                  style={{ color: c.budget && c.paise > c.budget ? t.red : t.dim, fontSize: 13 }}
                >
                  {rupees(c.paise)}
                  {c.budget ? ` of ${rupees(c.budget)}` : ""}
                </Text>
              </View>
              {c.budget ? (
                <Bar
                  t={t}
                  value={c.paise / c.budget}
                  tone={
                    c.paise > c.budget ? "red" : c.paise > c.budget * 0.8 ? "yellow" : undefined
                  }
                />
              ) : null}
            </View>
          ))}
        </Card>
      ) : null}

      <Card>
        <H t={t}>Add an expense</H>
        <AddExpense t={t} day={day} onAdded={reload} />
      </Card>

      <Card>
        <H t={t}>This month's expenses</H>
        <ListTools
          t={t}
          q={q}
          setQ={setQ}
          sort={sort}
          setSort={setSort}
          sorts={SORTS}
          placeholder="Search by what or category"
        />
        {list.error ? <Note t={t} text={list.error} /> : null}
        {!list.data?.length ? (
          <Empty t={t} text="No expenses this month yet." />
        ) : !rows.length ? (
          <Empty t={t} text={`No expenses match “${q}”.`} />
        ) : (
          rows.map((e) => <ExpenseRow key={e.id} t={t} e={e} onChange={reload} />)
        )}
      </Card>
    </Screen>
  );
}

function Tile({ t, label, value }: { t: Palette; label: string; value: string }) {
  return (
    <View
      style={{
        minWidth: "47%",
        flexGrow: 1,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: t.line,
        padding: 10,
      }}
    >
      <Text style={{ color: t.dim, fontSize: 12 }}>{label}</Text>
      <Text style={{ color: t.ink, fontSize: 16, fontWeight: "700" }}>{value}</Text>
    </View>
  );
}
