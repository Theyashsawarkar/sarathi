/**
 * Sandhyā: the evening review. Every expense of the day is logged first
 * (or "nothing spent today"), then mood, energy, the win, the struggle;
 * then the day closes.
 */
import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { localDay, rupees } from "../core/logic";
import { useGet, useToday, write } from "../core/sync";
import { Btn, Card, Empty, Field, H, ListTools, Note, Pill, Scale, Screen } from "../ui/kit";
import { AddExpense, type Expense, ExpenseRow, SORTS, type Sort, sortExpenses } from "../ui/money";
import { useTheme } from "../ui/theme";

export default function Sandhya() {
  const t = useTheme();
  const { today } = useToday();
  const day = today?.day ?? localDay();
  const [tick, setTick] = useState(0);
  const list = useGet<Expense[]>(`/api/expenses?from=${day}&to=${day}`, [tick]);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [noSpend, setNoSpend] = useState(false);
  const [mood, setMood] = useState<number | null>(null);
  const [energy, setEnergy] = useState<number | null>(null);
  const [win, setWin] = useState("");
  const [struggle, setStruggle] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ text: string; tone: "red" | "yellow" } | null>(null);
  const [closed, setClosed] = useState(false);

  const rows = useMemo(() => sortExpenses(list.data ?? [], q, sort), [list.data, q, sort]);
  const total = (list.data ?? []).reduce((s, e) => s + e.amountPaise, 0);
  const logged = (list.data?.length ?? 0) > 0 || noSpend;
  const done = closed || today?.reviewOpen === false;

  const reload = () => setTick((n) => n + 1);

  const close = async () => {
    if (!logged)
      return setMsg({
        text: "Log today's expenses first, or say nothing was spent.",
        tone: "yellow",
      });
    try {
      const r = await write(
        "POST",
        "/api/review",
        {
          day,
          ...(mood ? { mood } : {}),
          ...(energy ? { energy } : {}),
          ...(win.trim() ? { win: win.trim() } : {}),
          ...(struggle.trim() ? { struggle: struggle.trim() } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        "the day's review",
      );
      setClosed(true);
      setMsg(
        "queued" in (r as object)
          ? { text: "Saved here; it goes to the laptop when the link is back.", tone: "yellow" }
          : null,
      );
    } catch (e) {
      setMsg({ text: (e as Error).message, tone: "red" });
    }
  };

  return (
    <Screen title="Evening" sub="review the day" onRefresh={reload} refreshing={list.loading}>
      {msg ? <Note t={t} text={msg.text} tone={msg.tone} /> : null}
      {done ? (
        <Card tone="green">
          <Text style={{ color: t.green, fontSize: 16, fontWeight: "700" }}>
            The day is closed.
          </Text>
          <Text style={{ color: t.dim, fontSize: 14 }}>
            Rest well. Tomorrow's plan comes in the morning.
          </Text>
        </Card>
      ) : null}

      <Card tone={logged ? undefined : "yellow"}>
        <View
          style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
        >
          <H t={t}>Today's expenses</H>
          {logged ? (
            <Pill
              t={t}
              text={noSpend && !list.data?.length ? "nothing spent" : rupees(total)}
              tone="green"
            />
          ) : (
            <Pill t={t} text="required" tone="yellow" />
          )}
        </View>
        <AddExpense t={t} day={day} onAdded={reload} />
        {list.data && list.data.length > 2 ? (
          <ListTools
            t={t}
            q={q}
            setQ={setQ}
            sort={sort}
            setSort={setSort}
            sorts={SORTS}
            placeholder="Search expenses"
          />
        ) : null}
        {list.error ? <Note t={t} text={list.error} /> : null}
        {!list.data?.length ? (
          <View style={{ gap: 8 }}>
            <Empty t={t} text="No expenses logged today." />
            <Btn
              t={t}
              text={noSpend ? "Nothing spent today ✓" : "I spent nothing today"}
              kind={noSpend ? "done" : "plain"}
              onPress={async () => {
                await write("POST", "/api/expenses/none", { day }, "no spending today").catch(
                  () => {},
                );
                setNoSpend(true);
              }}
            />
          </View>
        ) : !rows.length ? (
          <Empty t={t} text={`No expenses match “${q}”.`} />
        ) : (
          rows.map((e) => <ExpenseRow key={e.id} t={t} e={e} onChange={reload} />)
        )}
      </Card>

      <Card>
        <H t={t}>How was the day</H>
        <Scale t={t} label="Mood" value={mood} onChange={setMood} low="low" high="bright" />
        <Scale t={t} label="Energy" value={energy} onChange={setEnergy} low="drained" high="full" />
        <Field t={t} value={win} onChange={setWin} placeholder="The win" multiline />
        <Field t={t} value={struggle} onChange={setStruggle} placeholder="The struggle" multiline />
        <Field
          t={t}
          value={note}
          onChange={setNote}
          placeholder="Anything else (optional)"
          multiline
        />
        <Btn
          t={t}
          text={done ? "Update the review" : "Close the day"}
          kind="main"
          icon="moon"
          onPress={close}
          disabled={!logged}
        />
        {!logged ? (
          <Text style={{ color: t.yellow, fontSize: 13 }}>Log the expenses above first.</Text>
        ) : null}
      </Card>
    </Screen>
  );
}
