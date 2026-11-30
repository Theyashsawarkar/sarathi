/** Plan: the visions and the goals under them (search and sort, filter by status). */
import { matches, sortBy } from "@sarathi/core";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useGet } from "../core/sync";
import { Card, Empty, H, ListTools, Note, Pill, Screen } from "../ui/kit";
import { type Palette, useTheme } from "../ui/theme";

interface Goal {
  id: number;
  parentId: number | null;
  area: string;
  title: string;
  why: string | null;
  metric: string | null;
  target: string | null;
  due: string | null;
  status: string;
  createdAt: string;
}
interface Vision {
  id: number;
  horizon: string;
  text: string;
}

type Sort = "newest" | "oldest" | "name" | "name-desc" | "due" | "area";
const SORTS: [Sort, string][] = [
  ["newest", "Newest"],
  ["oldest", "Oldest"],
  ["name", "Name A–Z"],
  ["name-desc", "Name Z–A"],
  ["due", "Due soonest"],
  ["area", "Area"],
];
const STATUS = ["active", "paused", "done", "dropped", "all"] as const;

export default function Plan() {
  const t = useTheme();
  const [tick, setTick] = useState(0);
  const goals = useGet<Goal[]>("/api/goals", [tick]);
  const visions = useGet<Vision[]>("/api/visions", [tick]);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [status, setStatus] = useState<(typeof STATUS)[number]>("active");

  const rows = useMemo(() => {
    const hit = (goals.data ?? []).filter(
      (g) =>
        (status === "all" || g.status === status) &&
        matches([g.title, g.area, g.why, g.metric, g.target], q),
    );
    switch (sort) {
      case "oldest":
        return sortBy(hit, (g) => g.createdAt, "asc");
      case "name":
        return sortBy(hit, (g) => g.title.toLowerCase(), "asc");
      case "name-desc":
        return sortBy(hit, (g) => g.title.toLowerCase(), "desc");
      case "due":
        return sortBy(hit, (g) => g.due, "asc");
      case "area":
        return sortBy(hit, (g) => g.area, "asc");
      default:
        return sortBy(hit, (g) => g.createdAt, "desc");
    }
  }, [goals.data, q, sort, status]);

  return (
    <Screen
      title="Plan"
      sub="where the chariot is going"
      onRefresh={() => setTick((n) => n + 1)}
      refreshing={goals.loading}
    >
      {goals.error ? <Note t={t} text={goals.error} /> : null}
      {visions.data?.length ? (
        <Card>
          <H t={t}>Vision</H>
          {visions.data.map((v) => (
            <View key={v.id} style={{ gap: 2 }}>
              <Text style={{ color: t.faint, fontSize: 12 }}>{v.horizon}</Text>
              <Text style={{ color: t.ink, fontSize: 15, lineHeight: 21 }}>{v.text}</Text>
            </View>
          ))}
        </Card>
      ) : null}
      <Card>
        <H t={t}>Goals</H>
        <ListTools
          t={t}
          q={q}
          setQ={setQ}
          sort={sort}
          setSort={setSort}
          sorts={SORTS}
          placeholder="Search goals"
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 6 }}
        >
          {STATUS.map((s) => (
            <Pressable
              key={s}
              onPress={() => setStatus(s)}
              accessibilityRole="button"
              accessibilityState={{ selected: status === s }}
              accessibilityLabel={`Show ${s} goals`}
            >
              <Pill t={t} text={s} tone={status === s ? "on" : undefined} />
            </Pressable>
          ))}
        </ScrollView>
        {!goals.data?.length ? (
          <Empty t={t} text="No goals yet: the intake in Claude Code, or Saṃvāda, sets them." />
        ) : !rows.length ? (
          <Empty
            t={t}
            text={
              q
                ? `No ${status === "all" ? "" : `${status} `}goals match “${q}”.`
                : `No ${status} goals.`
            }
          />
        ) : (
          rows.map((g) => <GoalRow key={g.id} t={t} g={g} />)
        )}
      </Card>
    </Screen>
  );
}

function GoalRow({ t, g }: { t: Palette; g: Goal }) {
  const tone = g.status === "done" ? "green" : g.status === "paused" ? "yellow" : undefined;
  return (
    <View style={{ gap: 4, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.line }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, color: t.ink, fontSize: 15, fontWeight: "600" }}>{g.title}</Text>
        <Pill t={t} text={g.status} tone={tone} />
      </View>
      <Text style={{ color: t.faint, fontSize: 12 }}>
        {[
          g.area,
          g.metric && g.target ? `${g.metric}: ${g.target}` : g.target,
          g.due ? `by ${g.due}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      {g.why ? <Text style={{ color: t.dim, fontSize: 13 }}>{g.why}</Text> : null}
    </View>
  );
}
