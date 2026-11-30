/** The voice's pure parts: settings, which voice speaks, sentences, transcripts, parsed answers. No mic, no engines. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cleanTranscript,
  defaults,
  loadVoiceConfig,
  piperModel,
  resolveConfig,
  scriptOf,
  speakable,
  voiceFor,
} from "../src/features/voice/config.js";
import { checkParsed, parseMessages } from "../src/features/voice/parse.js";

const env = {
  HOME: "/home/test",
  XDG_DATA_HOME: "/home/test/.local/share",
  XDG_CONFIG_HOME: "/home/test/.config",
};

describe("voice config", () => {
  it("defaults are local: whisper.cpp and Piper, a voice for every mode", () => {
    const c = resolveConfig({}, env);
    expect(c.stt.kind).toBe("whisper-cpp");
    expect(c.tts.kind).toBe("piper");
    if (c.tts.kind !== "piper") throw new Error();
    expect(Object.keys(c.tts.voices).sort()).toEqual(["acharya", "guru", "sakha", "yoddha"]);
    expect(c.tts.voicesDir).toBe("/home/test/.local/share/sarathi/voices");
  });

  it("merges a partial file over the defaults, mode by mode", () => {
    const c = resolveConfig(
      {
        stt: { language: "hi" },
        tts: { voices: { yoddha: { en: { model: "en_US-ryan-medium" } } } },
        warm: false,
      },
      env,
    );
    if (c.stt.kind !== "whisper-cpp" || c.tts.kind !== "piper") throw new Error();
    expect(c.stt.language).toBe("hi");
    expect(c.stt.model).toContain("ggml-base");
    expect(c.tts.voices.yoddha?.en.model).toBe("en_US-ryan-medium");
    expect(c.tts.voices.yoddha?.hi?.model).toBe("hi_IN-rohan-medium");
    expect(c.tts.voices.sakha?.en.speaker).toBe(19);
    expect(c.warm).toBe(false);
  });

  it("a section that switches engine stands alone", () => {
    const c = resolveConfig(
      {
        stt: {
          kind: "openai",
          baseUrl: "https://speech.example.test/v1",
          keyFile: "~/.config/sarathi/stt.key",
          model: "whisper-1",
        },
        tts: {
          kind: "kokoro",
          baseUrl: "http://127.0.0.1:8880/v1",
          model: "kokoro",
          voices: { sakha: { en: { voice: "hm_omega" } } },
        },
      },
      env,
    );
    expect(c.stt).toMatchObject({ kind: "openai", keyFile: "/home/test/.config/sarathi/stt.key" });
    expect("model" in c.stt && c.stt.model).toBe("whisper-1");
    expect(c.tts.kind).toBe("kokoro");
    expect(c.tts.kind !== "piper" && c.tts.format).toBe("wav");
  });

  it("rejects what can't work, plainly", () => {
    expect(() => resolveConfig({ stt: { kind: "openai" } }, env)).toThrow();
    expect(() =>
      resolveConfig({ tts: { voices: { sakha: { en: { model: "x", length: 9 } } } } }, env),
    ).toThrow();
    expect(() => resolveConfig({ stt: { kind: "carrier-pigeon" } }, env)).toThrow();
  });

  it("reads voice.json and says when it isn't JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "sarathi-voice-"));
    const e = { ...env, XDG_CONFIG_HOME: dir };
    expect(loadVoiceConfig(e).stt.kind).toBe("whisper-cpp");
    mkdirSync(join(dir, "sarathi"));
    writeFileSync(join(dir, "sarathi", "voice.json"), '{"maxSeconds": 30}');
    expect(loadVoiceConfig(e).maxSeconds).toBe(30);
    writeFileSync(join(dir, "sarathi", "voice.json"), "{nope");
    expect(() => loadVoiceConfig(e)).toThrow(/isn't valid JSON/);
  });
});

describe("which voice speaks", () => {
  const voices =
    defaults(env).tts.kind === "piper"
      ? (
          defaults(env).tts as {
            voices: Record<string, { en: { model: string }; hi?: { model: string } }>;
          }
        ).voices
      : {};

  it("each mode has its own voice", () => {
    const picked = ["sakha", "guru", "acharya", "yoddha"].map((m) =>
      JSON.stringify(voiceFor(voices, m, "Well done.").voice),
    );
    expect(new Set(picked).size).toBe(4);
  });

  it("Devanagari replies get the mode's Hindi voice", () => {
    expect(voiceFor(voices, "guru", "शाबाश, आज अच्छा किया।")).toMatchObject({
      lang: "hi",
      voice: { model: "hi_IN-pratham-medium" },
    });
    expect(voiceFor(voices, "guru", "Shabash, Pārtha.").lang).toBe("en");
  });

  it("an unknown mode falls back to sakha; a mode without Hindi speaks English", () => {
    expect(voiceFor(voices, "nonsense", "Hi").voice).toEqual(voiceFor(voices, "sakha", "Hi").voice);
    expect(voiceFor({ sakha: { en: { model: "a" } } }, "sakha", "नमस्ते").lang).toBe("en");
  });

  it("script detection", () => {
    expect(scriptOf("आज gym गया")).toBe("hi");
    expect(scriptOf("Today I went to the gym, आज")).toBe("en");
  });

  it("voice names resolve in the voices folder", () => {
    expect(piperModel("/v", "en_US-kusal-medium")).toBe("/v/en_US-kusal-medium.onnx");
    expect(piperModel("/v", "/abs/x.onnx")).toBe("/abs/x.onnx");
  });
});

describe("text for the voice", () => {
  it("drops marks, markdown and verse ids for English voices", () => {
    expect(speakable("**Rise**, Mahābāho. See BG 2.3 — Pārtha!")).toBe(
      "Rise, Mahabaho. See — Partha!",
    );
    expect(speakable("Kṛṣṇa’s Saṃvāda")).toBe("Krsna’s Samvada");
  });

  it("cleans whisper output", () => {
    expect(
      cleanTranscript(
        "[00:00:00.000 --> 00:00:02.000]  Gym was good.\n[BLANK_AUDIO]\n (music) legs dead",
      ),
    ).toBe("Gym was good. legs dead");
    expect(cleanTranscript("\n")).toBe("");
  });
});

describe("spoken answers to fields", () => {
  it("asks for the kind's shape with the words", () => {
    const m = parseMessages("feedback", "gym was good, legs dead, 4 out of 5");
    expect(m[0]!.content).toContain('"effort"');
    expect(m[1]!.content).toBe("gym was good, legs dead, 4 out of 5");
  });

  it("keeps valid fields, drops what doesn't fit", () => {
    expect(
      checkParsed("feedback", {
        rating: 4,
        effort: "5",
        mood: null,
        note: "legs dead",
        skipped: false,
      }),
    ).toEqual({
      rating: 4,
      effort: 5,
      note: "legs dead",
      skipped: false,
    });
    expect(checkParsed("feedback", { rating: 9, effort: 0, mood: "great", note: "" })).toEqual({});
    expect(
      checkParsed("review", { mood: 3, energy: 2, win: "shipped the release", struggle: null }),
    ).toEqual({ mood: 3, energy: 2, win: "shipped the release" });
  });

  it("expenses: only real amounts survive", () => {
    expect(
      checkParsed("expenses", {
        expenses: [
          { amount: 250, category: "food", note: "dal rice" },
          { amount: "120", category: "travel" },
          { amount: -5, category: "food" },
          { amount: 40 },
          "junk",
        ],
      }),
    ).toEqual({
      expenses: [
        { amount: 250, category: "food", note: "dal rice" },
        { amount: 120, category: "travel" },
      ],
    });
    expect(checkParsed("expenses", "not an object")).toEqual({ expenses: [] });
  });
});
