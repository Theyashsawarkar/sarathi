/** Progress: screen time (phone and laptop) and music, for a day. */
import { matches, sortBy } from "@sarathi/core";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { localDay } from "../core/logic";
import { useGet } from "../core/sync";
import { Bar, Card, Empty, H, ListTools, Note, Pill, Screen } from "../ui/kit";
import { type Palette, useTheme } from "../ui/theme";

interface Summary {
  day: string;
  music: {
    minutes: number;
    plays: number;
    topArtists: { artist: string; minutes: number; plays: number }[];
  };
  agent: { prompts: number; projects: { project: string; prompts: number }[] };
  screen: { minutes: number; apps: { app: string; minutes: number; sessions: number }[] };
}
interface Ev {
  id: number;
  kind: string;
  at: string;
  data: {
    day?: string;
    app?: string;
    package?: string;
    minutes?: number;
    opens?: number;
    count?: number;
    night?: number;
  };
}

type Sort = "most" | "least" | "name" | "name-desc" | "opens";
const SORTS: [Sort, string][] = [
  ["most", "Most time"],
  ["least", "Least time"],
  ["name", "Name A–Z"],
  ["name-desc", "Name Z–A"],
  ["opens", "Most opened"],
];

const mins = (m: number) =>
  m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`;

export default function Progress() {
  const t = useTheme();
  const [back, setBack] = useState(0);
  const d = new Date();
  d.setDate(d.getDate() - back);
  const day = localDay(d);
  const next = new Date(d);
  next.setDate(next.getDate() + 1);
  const summary = useGet<Summary>(`/api/sakshi/summary?day=${day}`);
  const phone = useGet<Ev[]>(
    `/api/events?source=phone&from=${day}&to=${localDay(next)}&limit=1000`,
  );
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("most");

  const apps = (phone.data ?? []).filter((e) => e.kind === "app" && e.data.day === day);
  const unlocks = (phone.data ?? []).find((e) => e.kind === "unlocks" && e.data.day === day);
  const total = apps.reduce((s, e) => s + (e.data.minutes ?? 0), 0);
  const night = apps.reduce((s, e) => s + (e.data.night ?? 0), 0);
  const rows = useMemo(() => {
    const hit = apps.filter((e) => matches([e.data.app, e.data.package], q));
    const m = (e: Ev) => e.data.minutes ?? 0;
    const n = (e: Ev) => (e.data.app ?? "").toLowerCase();
    switch (sort) {
      case "least":
        return sortBy(hit, m, "asc");
      case "name":
        return sortBy(hit, n, "asc");
      case "name-desc":
        return sortBy(hit, n, "desc");
      case "opens":
        return sortBy(hit, (e) => e.data.opens ?? 0, "desc");
      default:
        return sortBy(hit, m, "desc");
    }
  }, [apps, q, sort]);
  const top = Math.max(1, ...apps.map((e) => e.data.minutes ?? 0));

  return (
    <Screen title="Progress" sub={back === 0 ? "today" : back === 1 ? "yesterday" : day} back>
      <View style={{ flexDirection: "row", gap: 6 }}>
        {[0, 1, 2, 3, 4, 5, 6].map((n) => (
          <Pressable
            key={n}
            onPress={() => setBack(n)}
            accessibilityRole="button"
            accessibilityState={{ selected: back === n }}
            accessibilityLabel={n === 0 ? "Today" : `${n} days ago`}
          >
            <Pill
              t={t}
              text={n === 0 ? "Today" : n === 1 ? "Yest." : `−${n}`}
              tone={back === n ? "on" : undefined}
            />
          </Pressable>
        ))}
      </View>
      {summary.error ? <Note t={t} text={summary.error} /> : null}

      <Card>
        <H t={t}>Phone screen time</H>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Big t={t} value={mins(total)} label="on the phone" />
          <Big t={t} value={String(unlocks?.data.count ?? "—")} label="unlocks" />
          <Big
            t={t}
            value={night ? mins(night) : "0"}
            label="after bedtime"
            tone={night > 20 ? "yellow" : undefined}
          />
        </View>
        {!apps.length ? (
          <Empty
            t={t}
            text="No phone screen time for this day yet. Grant usage access in Settings."
          />
        ) : (
          <>
            <ListTools
              t={t}
              q={q}
              setQ={setQ}
              sort={sort}
              setSort={setSort}
              sorts={SORTS}
              placeholder="Search apps"
            />
            {!rows.length ? <Empty t={t} text={`No apps match “${q}”.`} /> : null}
            {rows.map((e) => (
              <AppRow
                key={e.id}
                t={t}
                name={e.data.app ?? "?"}
                minutes={e.data.minutes ?? 0}
                sub={`${e.data.opens ?? 0} opens`}
                top={top}
              />
            ))}
          </>
        )}
      </Card>

      {summary.data ? (
        <>
          <Card>
            <H t={t}>Laptop screen time</H>
            <Text style={{ color: t.ink, fontSize: 22, fontWeight: "700" }}>
              {mins(summary.data.screen.minutes)}
            </Text>
            {summary.data.screen.apps.slice(0, 6).map((a) => (
              <AppRow
                key={a.app}
                t={t}
                name={a.app}
                minutes={a.minutes}
                sub={`${a.sessions} sessions`}
                top={Math.max(1, summary.data?.screen.apps[0]?.minutes ?? 1)}
              />
            ))}
          </Card>
          <Card>
            <H t={t}>Music</H>
            <Text style={{ color: t.ink, fontSize: 22, fontWeight: "700" }}>
              {mins(summary.data.music.minutes)} · {summary.data.music.plays} plays
            </Text>
            {!summary.data.music.topArtists.length ? (
              <Empty t={t} text="No music this day." />
            ) : null}
            {summary.data.music.topArtists.map((a) => (
              <View
                key={a.artist}
                style={{ flexDirection: "row", justifyContent: "space-between" }}
              >
                <Text style={{ color: t.ink, fontSize: 14 }}>{a.artist}</Text>
                <Text style={{ color: t.dim, fontSize: 13 }}>{mins(a.minutes)}</Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

function Big({
  t,
  value,
  label,
  tone,
}: {
  t: Palette;
  value: string;
  label: string;
  tone?: "yellow";
}) {
  return (
    <View style={{ flex: 1, borderRadius: 18, borderWidth: 1, borderColor: t.line, padding: 10 }}>
      <Text style={{ color: tone ? t[tone] : t.ink, fontSize: 17, fontWeight: "700" }}>
        {value}
      </Text>
      <Text style={{ color: t.dim, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

function AppRow({
  t,
  name,
  minutes,
  sub,
  top,
}: {
  t: Palette;
  name: string;
  minutes: number;
  sub: string;
  top: number;
}) {
  return (
    <View style={{ gap: 4, paddingVertical: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ color: t.ink, fontSize: 14, flex: 1 }} numberOfLines={1}>
          {name}
        </Text>
        <Text style={{ color: t.dim, fontSize: 13 }}>
          {mins(minutes)} · {sub}
        </Text>
      </View>
      <Bar t={t} value={minutes / top} />
    </View>
  );
}
