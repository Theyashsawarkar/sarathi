/**
 * Rest between sets: a big countdown, −15 / +15, Skip. The timer itself is
 * native (a notification with the same buttons, on the lock screen too, a
 * vibration at 10 s and at 0), so it runs with the app closed. The gym
 * screens (later) start it when a set is logged.
 */
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { native, type RestState } from "../../modules/sarathi-phone";
import { Btn, Card, H, Note, Screen } from "../ui/kit";
import { useTheme } from "../ui/theme";

const IDLE: RestState = { running: false, endsAt: 0, total: 0, label: "", next: "" };

export default function Rest() {
  const t = useTheme();
  const [s, setS] = useState<RestState>(() => native?.restState() ?? IDLE);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const sub = native?.addListener("onRest", () => setS(native?.restState() ?? IDLE));
    return () => sub?.remove();
  }, []);
  useEffect(() => {
    if (!s.running) return;
    const i = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(i);
  }, [s.running]);
  const left = s.running ? Math.max(0, Math.ceil((s.endsAt - now) / 1000)) : 0;
  const mm = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  const act = (f: () => void) => {
    f();
    setS(native?.restState() ?? IDLE);
  };
  return (
    <Screen title="Rest" sub={s.running ? s.label || "between sets" : "the rest timer"} back>
      {!native ? (
        <Note t={t} text="The rest timer needs the Android build of Sārathi." tone="yellow" />
      ) : null}
      <Card>
        <View style={{ alignItems: "center", paddingVertical: 18 }}>
          <Text
            accessibilityLabel={`${left} seconds left`}
            style={{
              color: left <= 10 && s.running ? t.peach : t.ink,
              fontSize: 88,
              fontWeight: "200",
              fontVariant: ["tabular-nums"],
            }}
          >
            {mm}
          </Text>
          {s.next ? <Text style={{ color: t.dim, fontSize: 15 }}>Next: {s.next}</Text> : null}
        </View>
        {s.running ? (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Btn t={t} text="−15 s" onPress={() => act(() => native?.adjustRest(-15))} />
            </View>
            <View style={{ flex: 1 }}>
              <Btn t={t} text="+15 s" onPress={() => act(() => native?.adjustRest(15))} />
            </View>
            <View style={{ flex: 1 }}>
              <Btn t={t} text="Skip" kind="main" onPress={() => act(() => native?.stopRest())} />
            </View>
          </View>
        ) : (
          <>
            <H t={t}>Start a rest</H>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {[45, 60, 90, 120, 180].map((n) => (
                <Btn
                  key={n}
                  t={t}
                  small
                  text={n < 60 ? `${n} s` : `${n / 60} min`.replace(".5 min", ":30")}
                  onPress={() => act(() => native?.startRest(n, "Rest", ""))}
                />
              ))}
            </View>
          </>
        )}
      </Card>
    </Screen>
  );
}
