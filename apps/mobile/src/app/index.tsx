/** Kurukṣetra: today's karma (Done / Skip, then the 10-second feedback card) and the status window. */
import { useRouter } from "expo-router";
import { useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { hhmm, type Karma, rupees, until } from "../core/logic";
import { outfitToday, refreshToday, tap, useGet, useToday } from "../core/sync";
import { Icon } from "../ui/icons";
import { Bar, Btn, Card, Empty, Field, H, IconBtn, Note, Pill, Scale, Screen } from "../ui/kit";
import { deva, type Palette, R, useTheme } from "../ui/theme";

const STATS: [string, string][] = [
  ["bala", "Bala"],
  ["buddhi", "Buddhi"],
  ["kausala", "Kauśala"],
  ["sambandha", "Sambandha"],
  ["tejas", "Tejas"],
];

export default function Today() {
  const t = useTheme();
  const router = useRouter();
  const { today } = useToday();
  const stats = useGet<{ stats: Record<string, number> }>("/api/stats?days=30");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Karma | null>(null);
  const [skipping, setSkipping] = useState<Karma | null>(null);
  const now = hhmm();
  const outfit = outfitToday();

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      await refreshToday();
      stats.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doTap = (k: Karma, op: "done" | "skip" | "reopen", body: Record<string, unknown> = {}) =>
    tap(k.id, op, body).catch((e: Error) => setError(e.message));

  const list = today?.karma.filter((k) => k.status !== "moved") ?? [];
  const pending = list.filter((k) => k.status === "pending");
  const done = list.filter((k) => k.status !== "pending");
  const maxStat = Math.max(1, ...STATS.map(([k]) => stats.data?.stats[k] ?? 0));

  return (
    <Screen
      title="Kurukṣetra"
      sub={today ? `${dayName(today.day)} · ${today.addressAs}` : "Today"}
      onRefresh={refresh}
      refreshing={busy}
      right={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <IconBtn t={t} name="chart" label="Progress" onPress={() => router.push("/progress")} />
          <IconBtn t={t} name="gear" label="Settings" onPress={() => router.push("/settings")} />
        </View>
      }
    >
      {error ? <Note t={t} text={error} /> : null}
      {!today ? (
        <Card>
          <Empty
            t={t}
            text="Today comes from your laptop. Link Sārathi with ekatva in Settings, then pull down to refresh."
          />
          <Btn t={t} text="Settings" kind="main" onPress={() => router.push("/settings")} />
        </Card>
      ) : (
        <>
          <Card>
            <View
              style={{
                flexDirection: "row",
                alignItems: "baseline",
                justifyContent: "space-between",
              }}
            >
              <H t={t}>Adhyāya {today.level.adhyaya}</H>
              <Text style={{ color: t.dim, fontSize: 12 }}>
                {today.level.into} / {today.level.needed} puṇya
              </Text>
            </View>
            <Text style={{ color: t.ink, fontSize: 20, fontWeight: "700" }}>
              {today.level.name}
            </Text>
            <Bar t={t} value={today.level.into / Math.max(1, today.level.needed)} />
            <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
              <Stat t={t} value={`+${today.punyaToday}`} label="puṇya today" />
              <Stat t={t} value={String(today.punyaTotal)} label="puṇya in all" />
              <Stat
                t={t}
                value={String(today.tapas)}
                label={today.tapas === 1 ? "day of tapas" : "days of tapas"}
                tone={today.tapas ? "peach" : undefined}
              />
            </View>
            {stats.data ? (
              <View style={{ gap: 7, marginTop: 6 }}>
                {STATS.map(([k, name]) => (
                  <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <Text style={{ color: t.dim, fontSize: 13, width: 86 }}>{name}</Text>
                    <View style={{ flex: 1 }}>
                      <Bar t={t} value={(stats.data?.stats[k] ?? 0) / maxStat} />
                    </View>
                    <Text style={{ color: t.ink, fontSize: 13, width: 40, textAlign: "right" }}>
                      {Math.round(stats.data?.stats[k] ?? 0)}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </Card>

          {today.next ? (
            <Card tone="peach">
              <H t={t} style={{ color: t.peach }}>
                Next{today.next.at ? ` · ${today.next.at} · ${until(today.next.at, now)}` : ""}
              </H>
              <Text style={{ color: t.ink, fontSize: 18, fontWeight: "700" }}>
                {today.next.title}
              </Text>
              {today.next.detail ? (
                <Text style={{ color: t.dim, fontSize: 14 }}>{today.next.detail}</Text>
              ) : null}
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Btn
                  t={t}
                  text="Done"
                  icon="check"
                  kind="main"
                  small
                  onPress={() => setFeedback(today.next)}
                />
                <Btn t={t} text="Skip" small onPress={() => setSkipping(today.next)} />
              </View>
            </Card>
          ) : null}

          <Card>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <H t={t}>Today's karma</H>
              <Text style={{ color: t.dim, fontSize: 12 }}>
                {done.filter((k) => k.status === "done").length} of {list.length} done
              </Text>
            </View>
            {!list.length ? <Empty t={t} text="Nothing planned yet for today." /> : null}
            {pending.map((k) => (
              <Row
                key={k.id}
                t={t}
                k={k}
                onDone={() => setFeedback(k)}
                onSkip={() => setSkipping(k)}
              />
            ))}
            {done.map((k) => (
              <Row key={k.id} t={t} k={k} onUndo={() => void doTap(k, "reopen")} />
            ))}
          </Card>

          {outfit ? (
            <Card>
              <H t={t}>Today's outfit</H>
              <Text style={{ color: t.ink, fontSize: 15 }}>{outfit}</Text>
            </Card>
          ) : null}

          {today.money ? (
            <Pressable
              onPress={() => router.replace("/artha")}
              accessibilityRole="button"
              accessibilityLabel="Open Artha"
            >
              <Card tone={today.money.left < 0 ? "red" : undefined}>
                <H t={t}>Allowance left today</H>
                <Text
                  style={{
                    color: today.money.left < 0 ? t.red : t.ink,
                    fontSize: 26,
                    fontWeight: "700",
                  }}
                >
                  {rupees(today.money.left)}
                </Text>
                <Bar
                  t={t}
                  value={today.money.spent / Math.max(1, today.money.allowance)}
                  tone={
                    today.money.left < 0
                      ? "red"
                      : today.money.spent > today.money.allowance * 0.8
                        ? "yellow"
                        : undefined
                  }
                />
                <Text style={{ color: t.dim, fontSize: 13 }}>
                  {rupees(today.money.spent)} spent of {rupees(today.money.allowance)}
                </Text>
              </Card>
            </Pressable>
          ) : null}

          {today.verse ? (
            <Card>
              <H t={t}>{today.verse.source}</H>
              <Text style={{ color: t.ink, fontSize: 17, lineHeight: 30, fontFamily: deva }}>
                {today.verse.sanskrit}
              </Text>
              {today.verse.translation ? (
                <Text style={{ color: t.dim, fontSize: 14, lineHeight: 20 }}>
                  {today.verse.translation}
                </Text>
              ) : null}
            </Card>
          ) : null}

          {today.reviewOpen && Number(now.slice(0, 2)) >= 19 ? (
            <Btn
              t={t}
              text="Close the day (Sandhyā)"
              icon="moon"
              onPress={() => router.replace("/sandhya")}
            />
          ) : null}
        </>
      )}

      <FeedbackCard
        t={t}
        k={feedback}
        onClose={() => setFeedback(null)}
        onSave={(body) => {
          const k = feedback;
          setFeedback(null);
          if (k) void doTap(k, "done", body);
        }}
      />
      <SkipCard
        t={t}
        k={skipping}
        onClose={() => setSkipping(null)}
        onSkip={(reason) => {
          const k = skipping;
          setSkipping(null);
          if (k) void doTap(k, "skip", reason ? { reason } : {});
        }}
      />
    </Screen>
  );
}

function dayName(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function Stat({
  t,
  value,
  label,
  tone,
}: {
  t: Palette;
  value: string;
  label: string;
  tone?: "peach";
}) {
  return (
    <View
      style={{ flex: 1, borderRadius: R.tile, borderWidth: 1, borderColor: t.line, padding: 10 }}
    >
      <Text style={{ color: tone ? t[tone] : t.ink, fontSize: 20, fontWeight: "700" }}>
        {value}
      </Text>
      <Text style={{ color: t.dim, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

function Row({
  t,
  k,
  onDone,
  onSkip,
  onUndo,
}: {
  t: Palette;
  k: Karma;
  onDone?: () => void;
  onSkip?: () => void;
  onUndo?: () => void;
}) {
  const done = k.status === "done";
  const skipped = k.status === "skipped";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 8,
        borderTopWidth: 1,
        borderTopColor: t.line,
      }}
    >
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={`${k.title}: ${done ? "done, tap to undo" : skipped ? "skipped, tap to undo" : "mark done"}`}
        accessibilityState={{ checked: done }}
        onPress={done || skipped ? onUndo : onDone}
        hitSlop={8}
        style={{
          width: 30,
          height: 30,
          borderRadius: 15,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: done ? 0 : 1.5,
          borderColor: skipped ? t.faint : t.lineHi,
          backgroundColor: done ? t.green : "transparent",
        }}
      >
        {done ? (
          <Icon name="check" size={18} color={t.dark ? "#000" : "#fff"} />
        ) : skipped ? (
          <Icon name="x" size={14} color={t.faint} />
        ) : null}
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text
          style={{
            color: done || skipped ? t.dim : t.ink,
            fontSize: 15,
            fontWeight: "600",
            textDecorationLine: skipped ? "line-through" : "none",
          }}
        >
          {k.title}
        </Text>
        <Text style={{ color: t.faint, fontSize: 12 }}>
          {[k.at, `${k.minutes} min`, k.area, `${k.punya} puṇya`].filter(Boolean).join(" · ")}
        </Text>
      </View>
      {onSkip ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Skip ${k.title}`}
          onPress={onSkip}
          hitSlop={8}
          style={{
            paddingHorizontal: 12,
            height: 32,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: t.line,
            justifyContent: "center",
          }}
        >
          <Text style={{ color: t.dim, fontSize: 13 }}>Skip</Text>
        </Pressable>
      ) : done ? (
        <Pill t={t} text="done" tone="green" />
      ) : null}
    </View>
  );
}

function Sheet({
  t,
  open,
  onClose,
  children,
}: {
  t: Palette;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal
      visible={open}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)" }}
        onPress={onClose}
        accessibilityLabel="Close"
      />
      <View
        style={{
          backgroundColor: t.page,
          borderTopLeftRadius: 32,
          borderTopRightRadius: 32,
          borderBottomLeftRadius: 32,
          borderBottomRightRadius: 32,
          borderWidth: 1,
          borderColor: t.lineHi,
          padding: 20,
          paddingBottom: 30,
          margin: 8,
          gap: 14,
        }}
      >
        <View
          style={{
            alignSelf: "center",
            width: 40,
            height: 4,
            borderRadius: 2,
            backgroundColor: t.lineHi,
          }}
        />
        {children}
      </View>
    </Modal>
  );
}

/** The 10-second card: how it went, effort, mood, one line. Everything optional. */
function FeedbackCard({
  t,
  k,
  onClose,
  onSave,
}: {
  t: Palette;
  k: Karma | null;
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => void;
}) {
  const [how, setHow] = useState<number | null>(null);
  const [effort, setEffort] = useState<number | null>(null);
  const [mood, setMood] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const reset = () => {
    setHow(null);
    setEffort(null);
    setMood(null);
    setNote("");
  };
  const save = (withFeedback: boolean) => {
    const line = note.trim();
    // the API has effort, mood and a note; "how it went" rides at the start of the note
    const text = [how ? `How it went: ${how}/5.` : "", line].filter(Boolean).join(" ");
    onSave(
      withFeedback
        ? {
            ...(effort ? { effort } : {}),
            ...(mood ? { mood } : {}),
            ...(text ? { note: text } : {}),
          }
        : {},
    );
    reset();
  };
  return (
    <Sheet t={t} open={!!k} onClose={onClose}>
      <Text style={{ color: t.ink, fontSize: 20, fontWeight: "700" }}>{k?.title}</Text>
      <Text style={{ color: t.dim, fontSize: 14 }}>Done. Ten seconds on how it went?</Text>
      <Scale t={t} label="How it went" value={how} onChange={setHow} low="badly" high="very well" />
      <Scale t={t} label="Effort" value={effort} onChange={setEffort} low="easy" high="all of me" />
      <Scale t={t} label="Mood" value={mood} onChange={setMood} low="low" high="bright" />
      <Field t={t} value={note} onChange={setNote} placeholder="One line (optional)" />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Btn t={t} text="Just done" onPress={() => save(false)} />
        </View>
        <View style={{ flex: 1 }}>
          <Btn t={t} text="Save" kind="main" icon="check" onPress={() => save(true)} />
        </View>
      </View>
    </Sheet>
  );
}

function SkipCard({
  t,
  k,
  onClose,
  onSkip,
}: {
  t: Palette;
  k: Karma | null;
  onClose: () => void;
  onSkip: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Sheet t={t} open={!!k} onClose={onClose}>
      <Text style={{ color: t.ink, fontSize: 20, fontWeight: "700" }}>Skip “{k?.title}”?</Text>
      <Text style={{ color: t.dim, fontSize: 14 }}>
        A word on why helps the plan fit you better.
      </Text>
      <Field t={t} value={reason} onChange={setReason} placeholder="Why (optional)" />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Btn t={t} text="Keep it" onPress={onClose} />
        </View>
        <View style={{ flex: 1 }}>
          <Btn
            t={t}
            text="Skip it"
            kind="main"
            onPress={() => {
              onSkip(reason.trim());
              setReason("");
            }}
          />
        </View>
      </View>
    </Sheet>
  );
}
