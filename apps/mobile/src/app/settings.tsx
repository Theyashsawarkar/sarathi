/**
 * Settings: the link with the laptop (ekatva), what waits in the outbox,
 * and what Sārathi may read on this phone (screen time, Health Connect,
 * notifications), each granted here with one button.
 */
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { AppState, PermissionsAndroid, Platform, Text, View } from "react-native";
import { native } from "../../modules/sarathi-phone";
import { queued, setSetting, setting } from "../core/db";
import { ekatva, SAYS, useLink } from "../core/link";
import { flush, useOutbox } from "../core/sync";
import { uploadHealth, uploadUsage } from "../core/upload";
import { Btn, Card, Field, H, Note, Pill, Screen } from "../ui/kit";
import { type Palette, useTheme } from "../ui/theme";

export default function Settings() {
  const t = useTheme();
  const router = useRouter();
  const link = useLink();
  const waiting = useOutbox();
  const [tick, setTick] = useState(0);
  const [health, setHealth] = useState<string[]>([]);
  const [notify, setNotify] = useState(native?.canNotify() ?? false);
  const [bed, setBed] = useState(setting("bedtime", "23:30"));
  const [msg, setMsg] = useState<string | null>(null);
  // set once "Grant usage access" was tapped: if it is still off afterwards,
  // Android probably greyed the switch out (a restricted setting)
  const [triedUsage, setTriedUsage] = useState(setting("triedUsage", "") === "1");
  const usage = native?.usageAccess() ?? false;
  const hc = native?.healthStatus() ?? "unsupported";

  // coming back from a settings page: look again
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && setTick((n) => n + 1));
    return () => sub.remove();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick re-reads the grants
  useEffect(() => {
    if (hc === "available") void native?.healthGranted().then(setHealth, () => {});
    setNotify(native?.canNotify() ?? false);
  }, [tick, hc]);

  const ok = link.status === "allowed";
  return (
    <Screen title="Settings" back>
      {msg ? <Note t={t} text={msg} tone="yellow" /> : null}
      <Card tone={ok ? undefined : "yellow"}>
        <H t={t}>Your laptop</H>
        <Row
          t={t}
          title="ekatva"
          sub={link.why && !ok ? `${SAYS[link.status]} (${link.why})` : SAYS[link.status]}
          on={ok}
        />
        {link.status === "unlinked" ||
        link.status === "disconnected" ||
        link.status === "connecting" ? (
          <Btn t={t} text="Link with ekatva" kind="main" onPress={() => ekatva().link()} />
        ) : null}
        <Row
          t={t}
          title="Waiting to send"
          sub={
            waiting
              ? `${waiting} ${waiting === 1 ? "thing" : "things"}: ${queued()
                  .slice(0, 3)
                  .map((q) => q.label || q.rpc)
                  .join(", ")}`
              : "Nothing: all sent"
          }
          on={!waiting}
          tone={waiting ? "yellow" : undefined}
        />
        {waiting && ok ? <Btn t={t} text="Send now" small onPress={() => void flush()} /> : null}
      </Card>

      <Card>
        <H t={t}>What Sārathi may read</H>
        <Row
          t={t}
          title="Screen time"
          sub="Time per app, unlocks, first and last use (Android's usage access)"
          on={usage}
        />
        {!usage ? (
          <>
            {triedUsage ? (
              <Note
                t={t}
                tone="yellow"
                text={
                  "Switch greyed out? Android locks usage access for apps installed outside a store. " +
                  "Open App info, tap ⋮ at the top right, then Allow restricted settings, and come back to grant it."
                }
              />
            ) : null}
            <Btn
              t={t}
              text="Grant usage access"
              onPress={() => {
                setSetting("triedUsage", "1");
                setTriedUsage(true);
                native?.openUsageAccess();
              }}
              disabled={!native}
            />
            {triedUsage ? (
              <Btn t={t} text="Open App info" small onPress={() => native?.openAppInfo()} />
            ) : null}
          </>
        ) : (
          <Btn
            t={t}
            text="Send screen time now"
            small
            onPress={() =>
              setMsg(uploadUsage(true) ? "Screen time queued for the laptop." : "Nothing to send.")
            }
          />
        )}
        <Row
          t={t}
          title="Health Connect"
          sub={
            hc === "available"
              ? health.length
                ? `Reading ${health.length} of 4: steps, sleep, heart rate, weight`
                : "Steps, sleep, heart rate and weight, from any watch or scale"
              : hc === "update" || hc === "not-installed"
                ? "Health Connect needs installing or updating"
                : "Not on this phone"
          }
          on={health.length > 0}
        />
        {hc === "available" ? (
          health.length < 4 ? (
            <Btn
              t={t}
              text="Allow Health Connect"
              onPress={() =>
                void native?.requestHealth().then(setHealth, (e: Error) => setMsg(e.message))
              }
            />
          ) : (
            <Btn
              t={t}
              text="Send health data now"
              small
              onPress={() =>
                void uploadHealth(true).then((r) =>
                  setMsg(r ? "Health data queued." : "Nothing new."),
                )
              }
            />
          )
        ) : hc === "update" || hc === "not-installed" ? (
          <Btn t={t} text="Get Health Connect" onPress={() => native?.openHealthInstall()} />
        ) : null}
        <Row t={t} title="Notifications" sub="Task times, nudges and the rest timer" on={notify} />
        {!notify && Platform.OS === "android" ? (
          <Btn
            t={t}
            text="Allow notifications"
            onPress={() =>
              void PermissionsAndroid.request(
                "android.permission.POST_NOTIFICATIONS" as never,
              ).then(() => setTick((n) => n + 1))
            }
          />
        ) : null}
      </Card>

      <Card>
        <H t={t}>Bedtime</H>
        <Text style={{ color: t.dim, fontSize: 13 }}>
          Phone use after this counts as night use.
        </Text>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <View style={{ width: 120 }}>
            <Field t={t} value={bed} onChange={setBed} placeholder="23:30" label="Bedtime, HH:MM" />
          </View>
          <Btn
            t={t}
            text="Save"
            small
            disabled={!/^([01]\d|2[0-3]):[0-5]\d$/.test(bed) || bed === setting("bedtime", "23:30")}
            onPress={() => {
              setSetting("bedtime", bed);
              setTick((n) => n + 1);
            }}
          />
        </View>
      </Card>

      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Btn t={t} text="Rest timer" icon="timer" onPress={() => router.push("/rest")} />
        </View>
        <View style={{ flex: 1 }}>
          <Btn t={t} text="About" icon="info" onPress={() => router.push("/about")} />
        </View>
      </View>
    </Screen>
  );
}

function Row({
  t,
  title,
  sub,
  on,
  tone,
}: {
  t: Palette;
  title: string;
  sub: string;
  on: boolean;
  tone?: "yellow";
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.ink, fontSize: 15, fontWeight: "600" }}>{title}</Text>
        <Text style={{ color: t.dim, fontSize: 13 }}>{sub}</Text>
      </View>
      <Pill t={t} text={on ? "on" : "off"} tone={on ? "green" : tone} />
    </View>
  );
}
