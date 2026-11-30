/**
 * Hold to talk, from any screen: the clip goes to the laptop (/api/talk),
 * which hears it, answers, and speaks; the reply plays with its words on
 * screen. The recorder itself lives in <TalkHost/> (expo-audio's hooks);
 * this is the state every screen shares.
 */
import { useSyncExternalStore } from "react";
import { transport } from "./link";
import type { Verse } from "./logic";
import { get, write } from "./sync";

export type TalkPhase = "idle" | "listening" | "thinking" | "speaking";

export interface Turn {
  id: string;
  who: "you" | "sarathi";
  text: string;
  mode?: string | null;
  verse?: Verse | null;
  at: number;
  pending?: boolean;
}

interface TalkState {
  phase: TalkPhase;
  turns: Turn[];
  error: string | null;
}

let state: TalkState = { phase: "idle", turns: [], error: null };
const subs = new Set<() => void>();
const set = (p: Partial<TalkState>) => {
  state = { ...state, ...p };
  for (const f of subs) f();
};

export function useTalk(): TalkState {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
}

export const setPhase = (phase: TalkPhase) =>
  set({ phase, ...(phase === "listening" ? { error: null } : {}) });
export const talkError = (error: string | null) => set({ error, phase: "idle" });

/** The host's controls, registered by <TalkHost/>. */
export const recorder: { start: () => void; stop: () => void } = {
  start: () => {},
  stop: () => {},
};

export function addTurn(t: Turn) {
  set({ turns: [...state.turns.filter((x) => x.id !== t.id), t].slice(-80) });
}

export function seedTurns(list: Turn[]) {
  if (!state.turns.length) set({ turns: list });
}

/** A verse quoted with a reply: an id (looked up) or the verse itself. */
export async function verseOf(v: unknown): Promise<Verse | null> {
  if (!v) return null;
  if (typeof v === "object" && "sanskrit" in (v as object)) return v as Verse;
  if (typeof v === "string") {
    try {
      return await get<Verse>(`/api/verse/${encodeURIComponent(v)}`);
    } catch {
      return null;
    }
  }
  return null;
}

export interface TalkAnswer {
  transcript?: string;
  reply?: string;
  mode?: string;
  verse?: unknown;
  audio?: string | null;
}

/** Sends a clip; with no link it waits in the outbox and the reply comes into Saṃvāda later. */
export async function sendClip(dataUrl: string): Promise<TalkAnswer | null> {
  const r = await write<TalkAnswer>("POST", "/api/talk", { audio: dataUrl }, "a voice message");
  if ("queued" in (r as object)) {
    addTurn({
      id: `q${Date.now()}`,
      who: "you",
      text: "Voice message, sent when the laptop is back",
      at: Date.now(),
      pending: true,
    });
    return null;
  }
  return r as TalkAnswer;
}

/** Typing, the fallback: /api/chat. */
export async function sendText(text: string): Promise<void> {
  const id = `t${Date.now()}`;
  addTurn({ id, who: "you", text, at: Date.now(), pending: !transport.up() });
  set({ phase: "thinking", error: null });
  try {
    const r = await write<{ reply: string; mode: string; verse: string | null }>(
      "POST",
      "/api/chat",
      { text },
      "a message",
    );
    if ("queued" in (r as object)) return set({ phase: "idle" });
    const a = r as { reply: string; mode: string; verse: string | null };
    addTurn({
      id: `r${id}`,
      who: "sarathi",
      text: a.reply,
      mode: a.mode,
      verse: await verseOf(a.verse),
      at: Date.now(),
    });
    set({ phase: "idle" });
  } catch (e) {
    talkError((e as Error).message);
  }
}
