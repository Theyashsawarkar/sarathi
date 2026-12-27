/**
 * Hold to talk. <TalkHost/> (once, in the root) owns the recorder and the
 * player; <TalkButton/> is the round button in the middle of the tab bar,
 * and on every other screen: hold to speak, let go to send, tap to open
 * Saṃvāda.
 */
import {
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { File, Paths } from "expo-file-system";
import { usePathname, useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { Pressable, Text, Vibration, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { addTurn, recorder, sendClip, setPhase, talkError, useTalk, verseOf } from "../core/talk";
import { Icon } from "./icons";
import { useTheme } from "./theme";

const CLIP = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 32000,
};

let player: ReturnType<typeof createAudioPlayer> | null = null;

async function play(dataUrl: string): Promise<void> {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl);
  if (!m) return;
  const ext = m[1]!.includes("wav")
    ? "wav"
    : m[1]!.includes("mpeg")
      ? "mp3"
      : m[1]!.includes("ogg")
        ? "ogg"
        : "m4a";
  const f = new File(Paths.cache, `reply.${ext}`);
  try {
    if (f.exists) f.delete();
  } catch {}
  f.create();
  f.write(m[2]!, { encoding: "base64" });
  player?.remove();
  player = createAudioPlayer({ uri: f.uri });
  setPhase("speaking");
  const sub = player.addListener("playbackStatusUpdate", (s) => {
    if (s.didJustFinish) {
      sub.remove();
      setPhase("idle");
    }
  });
  player.play();
}

export function TalkHost() {
  const rec = useAudioRecorder(CLIP);
  const started = useRef(0);
  useEffect(() => {
    recorder.start = async () => {
      try {
        const p = await requestRecordingPermissionsAsync();
        if (!p.granted)
          return talkError("Sārathi needs the microphone to hear you (Settings, Apps, Sārathi)");
        player?.pause();
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await rec.prepareToRecordAsync();
        rec.record();
        started.current = Date.now();
        Vibration.vibrate(15);
        setPhase("listening");
      } catch (e) {
        talkError(`couldn't listen: ${(e as Error).message}`);
      }
    };
    recorder.stop = async () => {
      if (!started.current) return;
      const long = Date.now() - started.current;
      started.current = 0;
      try {
        await rec.stop();
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        if (long < 500 || !rec.uri) return setPhase("idle");
        setPhase("thinking");
        const f = new File(rec.uri);
        const data = `data:audio/mp4;base64,${await f.base64()}`;
        try {
          f.delete();
        } catch {}
        const a = await sendClip(data);
        if (!a) return setPhase("idle");
        const at = Date.now();
        if (a.transcript) addTurn({ id: `y${at}`, who: "you", text: a.transcript, at });
        if (a.reply)
          addTurn({
            id: `s${at}`,
            who: "sarathi",
            text: a.reply,
            mode: a.mode ?? null,
            verse: await verseOf(a.verse),
            at,
          });
        if (a.audio) await play(a.audio);
        else setPhase("idle");
      } catch (e) {
        talkError((e as Error).message);
      }
    };
    return () => {
      recorder.start = () => {};
      recorder.stop = () => {};
    };
  }, [rec]);
  return null;
}

const SAY = {
  idle: "Hold to talk",
  listening: "Listening…",
  thinking: "Thinking…",
  speaking: "Speaking…",
} as const;

/** The round talk button: hold to speak; a tap opens Saṃvāda. */
export function TalkButton({ size = 62, float = false }: { size?: number; float?: boolean }) {
  const t = useTheme();
  const router = useRouter();
  const path = usePathname();
  const { phase } = useTalk();
  const insets = useSafeAreaInsets();
  const live = phase === "listening";
  const btn = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Talk to Sārathi: hold to speak, tap to open Chat"
      accessibilityHint={SAY[phase]}
      delayLongPress={180}
      onLongPress={() => recorder.start()}
      onPressOut={() => recorder.stop()}
      onPress={() => path !== "/samvada" && router.push("/samvada")}
      // The Pressable itself stays transparent and round: Android drew its
      // background as a sharp white square when the press state changed it.
      hitSlop={6}
      style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden" }}
    >
      {({ pressed }) => (
        <View
          style={{
            flex: 1,
            borderRadius: size / 2,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: live ? t.peach : t.hi,
            opacity: pressed && !live ? 0.88 : 1,
          }}
        >
          <Icon name="mic" size={size * 0.4} color={t.hiInk} />
        </View>
      )}
    </Pressable>
  );
  if (!float) return btn;
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        right: 18,
        bottom: insets.bottom + 18,
        alignItems: "flex-end",
        gap: 6,
      }}
    >
      {phase !== "idle" ? (
        <View
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: t.page,
            borderWidth: 1,
            borderColor: t.line,
          }}
        >
          <Text style={{ color: t.ink, fontSize: 13 }}>{SAY[phase]}</Text>
        </View>
      ) : null}
      {btn}
    </View>
  );
}
