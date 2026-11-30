/**
 * Saṃvāda: the one conversation, full screen. Hold the button to talk (or
 * open from the widget straight into listening: tap to send); typing is the
 * fallback. A verse quoted with a reply is a quiet card under it.
 */
import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, Text, View } from "react-native";
import { transport } from "../core/link";
import type { Verse } from "../core/logic";
import { get } from "../core/sync";
import { recorder, seedTurns, sendText, type Turn, useTalk, verseOf } from "../core/talk";
import { Icon } from "../ui/icons";
import { Field, Note, Screen } from "../ui/kit";
import { deva, type Palette, R, useTheme } from "../ui/theme";

interface Message {
  id: number;
  role: string;
  content: string;
  mode: string | null;
  meta: { verse?: string } & Record<string, unknown>;
  createdAt: string;
}

const MODES: Record<string, string> = {
  sakha: "Sakhā",
  guru: "Guru",
  acharya: "Ācārya",
  yoddha: "Yoddhā",
};

export default function Samvada() {
  const t = useTheme();
  const { listen } = useLocalSearchParams<{ listen?: string }>();
  const { turns, phase, error } = useTalk();
  const [text, setText] = useState("");
  const list = useRef<FlatList<Turn>>(null);

  // the last messages, once, so the screen opens on the conversation so far
  useEffect(() => {
    if (!transport.up()) return;
    void get<Message[]>("/api/messages?limit=30")
      .then(async (ms) => {
        const out: Turn[] = [];
        for (const m of ms.filter((x) => x.role !== "system"))
          out.push({
            id: `m${m.id}`,
            who: m.role === "user" ? "you" : "sarathi",
            text: m.content,
            mode: m.mode,
            verse: m.meta?.verse ? await verseOf(m.meta.verse) : null,
            at: Date.parse(m.createdAt),
          });
        seedTurns(out);
      })
      .catch(() => {});
  }, []);

  // from the widget: start listening at once
  useEffect(() => {
    if (listen === "1") recorder.start();
  }, [listen]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll down when a turn comes
  useEffect(() => {
    setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50);
  }, [turns.length]);

  const send = () => {
    const s = text.trim();
    if (!s) return;
    setText("");
    void sendText(s);
  };

  return (
    <Screen title="Saṃvāda" sub={SAY[phase]} scroll={false}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <FlatList
          ref={list}
          data={turns}
          keyExtractor={(x) => x.id}
          contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 20 }}
          ListEmptyComponent={
            <View style={{ paddingTop: 80, alignItems: "center", gap: 8 }}>
              <Text style={{ color: t.ink, fontSize: 17, fontWeight: "600" }}>Speak, Pārtha.</Text>
              <Text style={{ color: t.dim, fontSize: 14, textAlign: "center" }}>
                Hold the round button to talk, or type below.
              </Text>
            </View>
          }
          renderItem={({ item }) => <Bubble t={t} turn={item} />}
        />
        {error ? (
          <View style={{ paddingHorizontal: 16 }}>
            <Note t={t} text={error} />
          </View>
        ) : null}
        {phase === "listening" && listen === "1" ? (
          <View style={{ alignItems: "center", paddingVertical: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send what you said"
              onPress={() => recorder.stop()}
              style={{
                paddingHorizontal: 22,
                height: 44,
                borderRadius: 22,
                backgroundColor: t.peach,
                justifyContent: "center",
              }}
            >
              <Text style={{ color: t.hiInk, fontWeight: "700" }}>Listening · tap to send</Text>
            </Pressable>
          </View>
        ) : null}
        <View
          style={{
            flexDirection: "row",
            gap: 8,
            paddingHorizontal: 16,
            paddingBottom: 110,
            paddingTop: 6,
            alignItems: "flex-end",
          }}
        >
          <View style={{ flex: 1 }}>
            <Field
              t={t}
              value={text}
              onChange={setText}
              placeholder="Or type…"
              label="Message"
              onSubmit={send}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            onPress={send}
            disabled={!text.trim()}
            style={{
              width: 46,
              height: 46,
              borderRadius: 23,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: text.trim() ? t.hi : "transparent",
              borderWidth: text.trim() ? 0 : 1,
              borderColor: t.line,
            }}
          >
            <Icon name="send" size={20} color={text.trim() ? t.hiInk : t.faint} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const SAY = {
  idle: "Hold the button to talk",
  listening: "Listening…",
  thinking: "Thinking…",
  speaking: "Speaking…",
} as const;

function Bubble({ t, turn }: { t: Palette; turn: Turn }) {
  const you = turn.who === "you";
  return (
    <View style={{ alignItems: you ? "flex-end" : "flex-start", gap: 6 }}>
      {!you && turn.mode && MODES[turn.mode] ? (
        <Text style={{ color: t.faint, fontSize: 11, marginLeft: 6 }}>{MODES[turn.mode]}</Text>
      ) : null}
      <View
        style={{
          maxWidth: "86%",
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderRadius: R.tile,
          borderBottomRightRadius: you ? 6 : R.tile,
          borderBottomLeftRadius: you ? R.tile : 6,
          backgroundColor: you ? t.hi : t.card,
          borderWidth: you ? 0 : 1,
          borderColor: t.line,
          opacity: turn.pending ? 0.6 : 1,
        }}
      >
        <Text style={{ color: you ? t.hiInk : t.ink, fontSize: 15, lineHeight: 21 }}>
          {turn.text}
        </Text>
      </View>
      {turn.verse ? <VerseCard t={t} v={turn.verse} /> : null}
    </View>
  );
}

function VerseCard({ t, v }: { t: Palette; v: Verse }) {
  return (
    <View
      style={{
        maxWidth: "86%",
        borderRadius: R.tile,
        borderWidth: 1,
        borderColor: t.line,
        padding: 12,
        gap: 6,
      }}
    >
      <Text style={{ color: t.faint, fontSize: 11, letterSpacing: 1, textTransform: "uppercase" }}>
        {v.source}
      </Text>
      <Text style={{ color: t.ink, fontFamily: deva, fontSize: 15, lineHeight: 26 }}>
        {v.sanskrit}
      </Text>
      {v.translation ? (
        <Text style={{ color: t.dim, fontSize: 13, lineHeight: 18 }}>{v.translation}</Text>
      ) : null}
    </View>
  );
}
