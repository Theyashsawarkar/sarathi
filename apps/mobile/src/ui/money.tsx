/** Expenses, shared by Sandhyā and Artha: the add form, a row, search and sort. */
import { matches, sortBy } from "@sarathi/core";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { rupees } from "../core/logic";
import { write } from "../core/sync";
import { Icon } from "./icons";
import { Btn, Field, Pill } from "./kit";
import type { Palette } from "./theme";

export interface Expense {
  id: number;
  day: string;
  amountPaise: number;
  category: string;
  note: string | null;
  source: string;
  confirmed: boolean;
  createdAt: string;
}

export const CATEGORIES = [
  "food",
  "travel",
  "shopping",
  "fun",
  "family",
  "health",
  "bills",
  "other",
];

export type Sort = "newest" | "oldest" | "amount" | "amount-asc" | "name" | "name-desc";
export const SORTS: [Sort, string][] = [
  ["newest", "Newest"],
  ["oldest", "Oldest"],
  ["amount", "Amount ↓"],
  ["amount-asc", "Amount ↑"],
  ["name", "Name A–Z"],
  ["name-desc", "Name Z–A"],
];

export function sortExpenses(list: Expense[], q: string, sort: Sort): Expense[] {
  const hit = list.filter((e) => matches([e.category, e.note, e.source], q));
  const name = (e: Expense) => (e.note ?? e.category).toLowerCase();
  switch (sort) {
    case "oldest":
      return sortBy(hit, (e) => e.createdAt, "asc");
    case "amount":
      return sortBy(hit, (e) => e.amountPaise, "desc");
    case "amount-asc":
      return sortBy(hit, (e) => e.amountPaise, "asc");
    case "name":
      return sortBy(hit, name, "asc");
    case "name-desc":
      return sortBy(hit, name, "desc");
    default:
      return sortBy(hit, (e) => e.createdAt, "desc");
  }
}

export function AddExpense({ t, day, onAdded }: { t: Palette; day: string; onAdded: () => void }) {
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("food");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const add = async () => {
    const n = Number(amount.replace(/[,₹\s]/g, ""));
    if (!(n > 0)) return setErr("How much? A number in rupees.");
    setErr(null);
    try {
      await write(
        "POST",
        "/api/expenses",
        {
          day,
          amount: n,
          category,
          ...(note.trim() ? { note: note.trim() } : {}),
          source: "manual",
        },
        `₹${n} on ${category}`,
      );
      setAmount("");
      setNote("");
      onAdded();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ width: 110 }}>
          <Field
            t={t}
            value={amount}
            onChange={setAmount}
            placeholder="₹ amount"
            numeric
            label="Amount in rupees"
          />
        </View>
        <View style={{ flex: 1 }}>
          <Field
            t={t}
            value={note}
            onChange={setNote}
            placeholder="On what (lunch, auto…)"
            onSubmit={add}
          />
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {CATEGORIES.map((c) => (
          <Pressable
            key={c}
            onPress={() => setCategory(c)}
            accessibilityRole="radio"
            accessibilityState={{ selected: c === category }}
            accessibilityLabel={c}
          >
            <Pill t={t} text={c} tone={c === category ? "on" : undefined} />
          </Pressable>
        ))}
      </View>
      {err ? <Text style={{ color: t.red, fontSize: 13 }}>{err}</Text> : null}
      <Btn t={t} text="Add expense" icon="rupee" small onPress={add} />
    </View>
  );
}

export function ExpenseRow({ t, e, onChange }: { t: Palette; e: Expense; onChange: () => void }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 8,
        borderTopWidth: 1,
        borderTopColor: t.line,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.ink, fontSize: 15, fontWeight: "600" }}>
          {e.note ?? e.category}
        </Text>
        <Text style={{ color: t.faint, fontSize: 12 }}>
          {e.category} · {e.source}
          {e.confirmed ? "" : " · to confirm"}
        </Text>
      </View>
      <Text style={{ color: t.ink, fontSize: 15, fontWeight: "700" }}>{rupees(e.amountPaise)}</Text>
      {!e.confirmed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Confirm ${e.note ?? e.category}`}
          onPress={() =>
            void write(
              "PATCH",
              `/api/expenses/${e.id}`,
              { confirmed: true },
              "confirm an expense",
            ).then(onChange, () => {})
          }
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            borderWidth: 1,
            borderColor: `${t.green}66`,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="check" size={16} color={t.green} />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${e.note ?? e.category}`}
        onPress={() =>
          void write("DELETE", `/api/expenses/${e.id}`, undefined, "remove an expense").then(
            onChange,
            () => {},
          )
        }
        style={{
          width: 34,
          height: 34,
          borderRadius: 17,
          borderWidth: 1,
          borderColor: t.line,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="x" size={14} color={t.dim} />
      </Pressable>
    </View>
  );
}
