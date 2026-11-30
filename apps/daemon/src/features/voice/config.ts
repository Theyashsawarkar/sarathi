/**
 * The voice's settings and the pure choices made from them: which engine
 * hears (speech to text) and which speaks (text to speech), one voice per
 * persona mode, which language a reply is in, how a reply splits into
 * sentences. Read from ~/.config/sarathi/voice.json over the defaults below;
 * no engine is named anywhere else in the feature.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export const MODES = ["sakha", "guru", "acharya", "yoddha"] as const;
export type Mode = (typeof MODES)[number];
export const Mode = z.enum(MODES);

const WhisperCpp = z.object({
  kind: z.literal("whisper-cpp"),
  /** whisper-cli (one process per clip, the model loaded each time) */
  bin: z.string().default("whisper-cli"),
  /** whisper-server, kept running with the model loaded (`resident`) */
  server: z.string().default("whisper-server"),
  resident: z.boolean().default(true),
  model: z.string(),
  /** "auto" detects per clip (Hindi, Marathi, English); or "en", "hi", "mr" */
  language: z.string().default("auto"),
  /** words it should expect (names, Sanskrit terms): whisper's initial prompt */
  prompt: z.string().default(""),
  threads: z.number().int().min(1).max(64).default(4),
  /** extra arguments for both (e.g. ["-ng"] to keep it off the GPU) */
  args: z.array(z.string()).default([]),
});

const OpenAiStt = z.object({
  /** any OpenAI-style /audio/transcriptions API (a hosted one, or a local server) */
  kind: z.literal("openai"),
  baseUrl: z.string().url(),
  /** a file holding the API key (0600, never in a repo); none for a local server */
  keyFile: z.string().optional(),
  model: z.string(),
  language: z.string().optional(),
  prompt: z.string().optional(),
});

export const SttConfig = z.discriminatedUnion("kind", [WhisperCpp, OpenAiStt]);
export type SttConfig = z.infer<typeof SttConfig>;

const PiperVoice = z.object({
  /** an .onnx path, or a voice name looked up in voicesDir */
  model: z.string(),
  speaker: z.number().int().min(0).optional(),
  /** > 1 slower and calmer, < 1 quicker */
  length: z.number().min(0.5).max(2).optional(),
  noise: z.number().min(0).max(2).optional(),
  noiseW: z.number().min(0).max(2).optional(),
});
export type PiperVoice = z.infer<typeof PiperVoice>;

/** A mode's voices: English, and optionally one for replies written in Devanagari. */
const PiperModeVoices = z.object({ en: PiperVoice, hi: PiperVoice.optional() });

const Piper = z.object({
  kind: z.literal("piper"),
  /** the Python that has piper-tts (uv tool install piper-tts) */
  python: z.string(),
  voicesDir: z.string(),
  voices: z.partialRecord(Mode, PiperModeVoices),
});

const RemoteVoice = z.object({ voice: z.string(), speed: z.number().min(0.25).max(4).optional() });
const OpenAiTts = z.object({
  /** any OpenAI-style /audio/speech API; "kokoro" is the same API (Kokoro-FastAPI), local */
  kind: z.enum(["openai", "kokoro"]),
  baseUrl: z.string().url(),
  keyFile: z.string().optional(),
  model: z.string(),
  format: z.enum(["wav", "mp3", "opus"]).default("wav"),
  voices: z.partialRecord(Mode, z.object({ en: RemoteVoice, hi: RemoteVoice.optional() })),
});

export const TtsConfig = z.union([Piper, OpenAiTts]);
export type TtsConfig = z.infer<typeof TtsConfig>;

export const VoiceConfig = z.object({
  stt: SttConfig,
  tts: TtsConfig,
  /** start the resident engines with the daemon, so the first talk is as fast as the rest */
  warm: z.boolean().default(true),
  /** longest clip accepted, in seconds */
  maxSeconds: z.number().int().min(5).max(900).default(120),
  /** speak replies by sentence (the first one plays while the rest is made) */
  sentences: z.boolean().default(true),
});
export type VoiceConfig = z.infer<typeof VoiceConfig>;

export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "sarathi");
}
export function dataHome(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), "sarathi");
}

/**
 * The defaults: everything local. whisper.cpp with the multilingual base
 * model: on a Kaby Lake laptop's iGPU (Vulkan) it hears an 8 s clip in ~4 s,
 * small in ~15 s (better Hindi: Devanagari where base writes Hindi in Urdu
 * script, which the chat model still reads). Piper
 * with Indian-English voices (L2-ARCTIC's Hindi-speaking readers, Kusal)
 * and Hindi voices for Devanagari replies.
 */
export function defaults(env: NodeJS.ProcessEnv = process.env): VoiceConfig {
  const data = dataHome(env);
  const home = env.HOME ?? homedir();
  const v = (model: string, extra: Partial<PiperVoice> = {}): PiperVoice => ({ model, ...extra });
  return {
    stt: {
      kind: "whisper-cpp",
      bin: "whisper-cli",
      server: "whisper-server",
      resident: true,
      model: join(data, "whisper", "ggml-base-q5_1.bin"),
      language: "auto",
      prompt: "Sārathi, Pārtha, karma, puṇya, tapas, gym, Saṃvāda.",
      threads: 4,
      args: [],
    },
    tts: {
      kind: "piper",
      python: join(home, ".local/share/uv/tools/piper-tts/bin/python"),
      voicesDir: join(data, "voices"),
      voices: {
        // a friend: lighter and a little quicker
        sakha: {
          en: v("en_US-l2arctic-medium", { speaker: 19, length: 0.95 }),
          hi: v("hi_IN-rohan-medium", { length: 0.95 }),
        },
        // an elder: steady
        guru: {
          en: v("en_US-l2arctic-medium", { speaker: 10, length: 1.05 }),
          hi: v("hi_IN-pratham-medium", { length: 1.05 }),
        },
        // the teacher's counsel: calm and slow
        acharya: {
          en: v("en_US-kusal-medium", { length: 1.15 }),
          hi: v("hi_IN-pratham-medium", { length: 1.15 }),
        },
        // the warrior: short and firm
        yoddha: {
          en: v("en_US-l2arctic-medium", { speaker: 10, length: 0.88, noise: 0.5 }),
          hi: v("hi_IN-rohan-medium", { length: 0.88 }),
        },
      },
    },
    warm: true,
    maxSeconds: 120,
    sentences: true,
  };
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

/** Objects merge key by key; anything else in `over` replaces. */
function merge(base: unknown, over: unknown): unknown {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out: Obj = { ...base };
  for (const [k, val] of Object.entries(over)) out[k] = merge(base[k], val);
  return out;
}

/**
 * The file's settings over the defaults. A section that switches engine
 * (`kind` differs from the default's) stands alone: an OpenAI STT section
 * doesn't inherit whisper.cpp's model path.
 */
export function resolveConfig(raw: unknown, env: NodeJS.ProcessEnv = process.env): VoiceConfig {
  const base = defaults(env);
  const file = isObj(raw) ? raw : {};
  const section = (key: "stt" | "tts") => {
    const own = file[key];
    if (!isObj(own)) return base[key];
    return own.kind && own.kind !== base[key].kind ? own : merge(base[key], own);
  };
  const cfg = VoiceConfig.parse({
    ...base,
    ...file,
    stt: section("stt"),
    tts: section("tts"),
  });
  return expandPaths(cfg, env);
}

const tilde = (p: string, env: NodeJS.ProcessEnv) =>
  p.startsWith("~/") ? join(env.HOME ?? homedir(), p.slice(2)) : p;

function expandPaths(cfg: VoiceConfig, env: NodeJS.ProcessEnv): VoiceConfig {
  const t = (p: string) => tilde(p, env);
  const stt =
    cfg.stt.kind === "whisper-cpp"
      ? { ...cfg.stt, bin: t(cfg.stt.bin), server: t(cfg.stt.server), model: t(cfg.stt.model) }
      : { ...cfg.stt, ...(cfg.stt.keyFile ? { keyFile: t(cfg.stt.keyFile) } : {}) };
  const tts =
    cfg.tts.kind === "piper"
      ? { ...cfg.tts, python: t(cfg.tts.python), voicesDir: t(cfg.tts.voicesDir) }
      : { ...cfg.tts, ...(cfg.tts.keyFile ? { keyFile: t(cfg.tts.keyFile) } : {}) };
  return { ...cfg, stt, tts };
}

export function voiceConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(configDir(env), "voice.json");
}

/** Reads ~/.config/sarathi/voice.json (missing: the defaults). A broken file is an error, said plainly. */
export function loadVoiceConfig(env: NodeJS.ProcessEnv = process.env): VoiceConfig {
  const path = voiceConfigPath(env);
  if (!existsSync(path)) return resolveConfig({}, env);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`${path} isn't valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return resolveConfig(raw, env);
}

// ---------------------------------------------------------------- choices

/** Hindi (Devanagari, which Marathi shares) when most letters are Devanagari, else English. */
export function scriptOf(text: string): "hi" | "en" {
  const deva = (text.match(/[ऀ-ॿ]/g) ?? []).length;
  const latin = (text.match(/[A-Za-zÀ-ɏḀ-ỿ]/g) ?? []).length;
  return deva > latin ? "hi" : "en";
}

export const asMode = (m: unknown): Mode => (Mode.safeParse(m).success ? (m as Mode) : "sakha");

/** The voice a reply is spoken in: its mode's, in its script's language (English when the mode has no Hindi voice). */
export function voiceFor<V>(
  voices: Partial<Record<Mode, { en: V; hi?: V | undefined }>>,
  mode: unknown,
  text: string,
): { voice: V; lang: "hi" | "en" } {
  const m = asMode(mode);
  const set = voices[m] ?? voices.sakha ?? Object.values(voices)[0];
  if (!set) throw new Error("no voices are set in voice.json");
  if (scriptOf(text) === "hi" && set.hi) return { voice: set.hi, lang: "hi" };
  return { voice: set.en, lang: "en" };
}

/** An .onnx path for a Piper voice (a bare name is looked up in voicesDir). */
export function piperModel(voicesDir: string, model: string): string {
  if (model.includes("/")) return model;
  return join(voicesDir, model.endsWith(".onnx") ? model : `${model}.onnx`);
}

/**
 * What a voice can say: the English voices read "Mahābāho" as letters, so
 * marks come off Latin letters (Devanagari keeps its own), and markdown
 * and verse ids (shown on screen, not read out) go.
 */
export function speakable(text: string): string {
  return text
    .replace(/\*\*?|__|`|#+\s/g, "")
    .replace(/\b(BG|Gita)\s+\d+\.\d+\b/g, "")
    .replace(/[A-Za-zÀ-ɏḀ-ỿ]+/g, (w) => w.normalize("NFD").replace(/[̀-ͯ]/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

/** whisper.cpp's output: one line per segment, sometimes with [timestamps] and (sounds). */
export function cleanTranscript(raw: string): string {
  return raw
    .split("\n")
    .map((l) => l.replace(/^\[[^\]]*\]\s*/, "").trim())
    .join(" ")
    .replace(/\[(BLANK_AUDIO|MUSIC|NOISE|SILENCE)\]|\((music|silence|noise|applause)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}
