/**
 * Voice: hold to talk. A clip comes in (a data URL from the laptop popup,
 * the phone or `sarathi talk`), is heard (speech to text), answered by
 * Saṃvāda (which saves both messages) and spoken back in the reply's mode.
 * The engines come from ~/.config/sarathi/voice.json (features/voice/config.ts);
 * nothing here names one.
 */
import { spawn } from "node:child_process";
import { existsSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { messages } from "@sarathi/db";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { chat } from "../brain.js";
import type { Ctx, Feature } from "./types.js";
import { dataDir } from "./types.js";
import { saveDataUrl, wrap } from "./util.js";
import {
  asMode,
  loadVoiceConfig,
  Mode,
  type VoiceConfig,
  voiceConfigPath,
} from "./voice/config.js";
import {
  dataUrl,
  type Hearing,
  hearing,
  type Speaking,
  speaking,
  toOgg,
  toWav16k,
  which,
} from "./voice/engines.js";
import { checkParsed, PARSE_KINDS, parseMessages } from "./voice/parse.js";

// ------------------------------------------------------------- the engines

interface Engines {
  cfg: VoiceConfig;
  hear: Hearing;
  speak: Speaking;
  stamp: number;
}
let current: Engines | null = null;
let configError: string | null = null;

const stampOf = (p: string) => (existsSync(p) ? statSync(p).mtimeMs : 0);

/** The engines for the current voice.json (rebuilt when the file changes; the old ones stop). */
function engines(): Engines {
  const stamp = stampOf(voiceConfigPath());
  if (current && current.stamp === stamp) return current;
  let cfg: VoiceConfig;
  try {
    cfg = loadVoiceConfig();
    configError = null;
  } catch (e) {
    configError = e instanceof Error ? e.message : String(e);
    if (current) return current;
    throw e;
  }
  current?.hear.stop();
  current?.speak.stop();
  current = { cfg, hear: hearing(cfg.stt), speak: speaking(cfg.tts), stamp };
  return current;
}

// ------------------------------------------------------------- latency

interface Timing {
  at: string;
  stt: number;
  chat: number;
  tts: number;
  /** from the request to the first sentence's audio being ready */
  firstAudio: number | null;
}
const timings: Timing[] = [];
const note = (t: Timing) => {
  timings.push(t);
  if (timings.length > 30) timings.shift();
};
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? null;
};

// ------------------------------------------------------------- talk

const TalkInput = z
  .object({
    audio: z.string().min(16).optional(),
    /** typed instead of spoken */
    text: z.string().min(1).max(8000).optional(),
    /** speak in this mode instead of the reply's */
    mode: Mode.optional(),
    format: z.enum(["wav", "ogg"]).default("wav"),
    /** false: no audio back (the text answer only) */
    speak: z.boolean().default(true),
    /** NDJSON events as they're ready: transcript, reply, audio per sentence, done */
    stream: z.boolean().default(false),
  })
  .refine((b) => b.audio || b.text, { message: "send audio or text" });
type TalkInput = z.infer<typeof TalkInput>;

export type TalkEvent =
  | { type: "transcript"; transcript: string; ms: number }
  | {
      type: "reply";
      reply: string;
      mode: string;
      verse: string | null;
      actions: unknown[];
      ms: number;
    }
  | { type: "audio"; part: number; audio: string }
  | ({ type: "done" } & TalkResult)
  | { type: "error"; error: string };

export interface TalkResult {
  transcript: string;
  reply: string;
  mode: string;
  verse: string | null;
  actions: unknown[];
  audio: string | null;
  ms: { stt: number; chat: number; tts: number; total: number; firstAudio: number | null };
}

class Unheard extends Error {}

/** A clip (data URL) heard: saved, made 16 kHz mono, transcribed. */
async function hear(e: Engines, audio: string) {
  const clip = saveDataUrl("audio", audio);
  const wav = clip.replace(/\.\w+$/, ".16k.wav");
  try {
    const secs = await toWav16k(clip, wav);
    if (secs < 0.3) throw new Unheard("that was too short to hear");
    if (secs > e.cfg.maxSeconds) throw new Unheard(`clips are up to ${e.cfg.maxSeconds} s`);
    const t = Date.now();
    const transcript = await e.hear.transcribe(wav);
    return { clip, transcript, ms: Date.now() - t, seconds: secs };
  } finally {
    rmSync(wav, { force: true });
  }
}

/** Speaks text in a mode: a WAV (or Ogg) under ~/.local/share/sarathi/audio. */
async function say(
  e: Engines,
  text: string,
  mode: string,
  format: "wav" | "ogg",
  part?: (path: string) => void,
) {
  const base = join(
    dataDir("audio"),
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${asMode(mode)}`,
  );
  const t = Date.now();
  const r = await e.speak.speak(text, mode, `${base}.wav`, e.cfg.sentences ? part : undefined);
  let path = r.path;
  if (format === "ogg" && path.endsWith(".wav")) {
    await toOgg(path, `${base}.ogg`);
    rmSync(path, { force: true });
    path = `${base}.ogg`;
  }
  return { ...r, path, ms: Date.now() - t };
}

/** Adds to a message's meta (jsonb merge). */
async function addMeta(ctx: Ctx, id: number, extra: Record<string, unknown>) {
  await ctx.store.db
    .update(messages)
    .set({ meta: sql`${messages.meta} || ${JSON.stringify(extra)}::jsonb` })
    .where(eq(messages.id, id));
}

/** The two messages chat() just saved: the user's words, then Sārathi's reply. */
async function savedPair(ctx: Ctx, after: number, said: string) {
  const u = await ctx.store.user();
  const rows = await ctx.store.db
    .select({ id: messages.id, role: messages.role, content: messages.content })
    .from(messages)
    .where(and(eq(messages.userId, u.id), gt(messages.id, after)))
    .orderBy(asc(messages.id))
    .limit(20);
  const mine = rows.find((m) => m.role === "user" && m.content === said);
  const reply = mine ? rows.find((m) => m.id > mine.id && m.role === "sarathi") : undefined;
  return { user: mine?.id ?? null, reply: reply?.id ?? null };
}

async function lastId(ctx: Ctx): Promise<number> {
  const [r] = await ctx.store.db
    .select({ m: sql<number>`coalesce(max(${messages.id}), 0)` })
    .from(messages);
  return Number(r?.m ?? 0);
}

/** One spoken turn of Saṃvāda. `emit` gets each step as soon as it's ready (for streaming). */
export async function talk(
  ctx: Ctx,
  input: TalkInput,
  emit: (e: TalkEvent) => void = () => {},
): Promise<TalkResult> {
  const e = engines();
  const t0 = Date.now();
  let transcript = input.text?.trim() ?? "";
  let clip: string | null = null;
  let sttMs = 0;
  if (input.audio) {
    const h = await hear(e, input.audio);
    clip = h.clip;
    transcript = h.transcript;
    sttMs = h.ms;
  }
  if (!transcript) throw new Unheard("I didn't hear any words");
  emit({ type: "transcript", transcript, ms: sttMs });

  const before = await lastId(ctx);
  const tc = Date.now();
  const r = await chat(ctx.store, ctx.models, transcript);
  const chatMs = Date.now() - tc;
  emit({
    type: "reply",
    reply: r.reply,
    mode: r.mode,
    verse: r.verse,
    actions: r.actions,
    ms: chatMs,
  });

  const mode = input.mode ?? r.mode;
  let audio: string | null = null;
  let path: string | null = null;
  let ttsMs = 0;
  let firstAudio: number | null = null;
  let voice: string | null = null;
  if (input.speak) {
    let n = 0;
    const part = input.stream
      ? (p: string) => {
          firstAudio ??= Date.now() - t0;
          emit({ type: "audio", part: n++, audio: dataUrl(p) });
          rmSync(p, { force: true });
        }
      : (p: string) => {
          firstAudio ??= Date.now() - t0;
          rmSync(p, { force: true });
        };
    try {
      const s = await say(e, r.reply, mode, input.format, part);
      path = s.path;
      voice = s.voice;
      ttsMs = s.ms;
      firstAudio ??= Date.now() - t0;
      audio = dataUrl(path);
    } catch (err) {
      // the answer still counts without a voice
      ctx.log(`voice: couldn't speak: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const ids = await savedPair(ctx, before, transcript);
  if (ids.user)
    await addMeta(ctx, ids.user, {
      via: input.audio ? "voice" : "typed",
      ...(clip ? { audio: clip, stt: { engine: e.hear.engine, ms: sttMs } } : {}),
    });
  if (ids.reply && path) await addMeta(ctx, ids.reply, { audio: path, voice, spokenMode: mode });

  const ms = { stt: sttMs, chat: chatMs, tts: ttsMs, total: Date.now() - t0, firstAudio };
  note({ at: new Date().toISOString(), stt: sttMs, chat: chatMs, tts: ttsMs, firstAudio });
  return { transcript, reply: r.reply, mode, verse: r.verse, actions: r.actions, audio, ms };
}

// ------------------------------------------------------------- parse

const ParseInput = z
  .object({
    kind: z.enum(PARSE_KINDS),
    text: z.string().min(1).max(8000).optional(),
    audio: z.string().min(16).optional(),
  })
  .refine((b) => b.audio || b.text, { message: "send audio or text" });

export async function parseSpoken(ctx: Ctx, input: z.infer<typeof ParseInput>) {
  let said = input.text?.trim() ?? "";
  let sttMs = 0;
  if (input.audio) {
    const h = await hear(engines(), input.audio);
    said = h.transcript;
    sttMs = h.ms;
  }
  if (!said) throw new Unheard("I didn't hear any words");
  const t = Date.now();
  const { value } = await ctx.models.json("parse", {
    messages: parseMessages(input.kind, said),
    temperature: 0,
  });
  return {
    kind: input.kind,
    transcript: said,
    fields: checkParsed(input.kind, value),
    ms: { stt: sttMs, parse: Date.now() - t },
  };
}

// ------------------------------------------------------------- status

export function voiceStatus() {
  let e: Engines | null = null;
  try {
    e = engines();
  } catch {}
  const recent = timings.slice(-10);
  return {
    config: { path: voiceConfigPath(), exists: existsSync(voiceConfigPath()), error: configError },
    stt: e
      ? {
          engine: e.hear.engine,
          ...e.hear.installed(),
          resident: e.hear.resident(),
          kind: e.cfg.stt.kind,
        }
      : null,
    tts: e
      ? {
          engine: e.speak.engine,
          ...e.speak.installed(),
          resident: e.speak.resident(),
          kind: e.cfg.tts.kind,
        }
      : null,
    tools: {
      ffmpeg: Boolean(which("ffmpeg")),
      record: which("pw-record") ? "pw-record" : which("arecord") ? "arecord" : null,
      play: which("pw-play") ? "pw-play" : which("aplay") ? "aplay" : null,
    },
    latency: {
      recent,
      median: recent.length
        ? {
            stt: median(recent.map((t) => t.stt)),
            chat: median(recent.map((t) => t.chat)),
            tts: median(recent.map((t) => t.tts)),
            firstAudio: median(
              recent.flatMap((t) => (t.firstAudio === null ? [] : [t.firstAudio])),
            ),
          }
        : null,
    },
  };
}

// ------------------------------------------------------------- local playing

const player = () => (which("pw-play") ? "pw-play" : which("aplay") ? "aplay" : null);

/** Plays files one after another on this laptop (the CLI and the MCP tool). */
function playQueue() {
  const queue: string[] = [];
  let busy: Promise<void> = Promise.resolve();
  return {
    push(path: string) {
      queue.push(path);
      busy = busy.then(
        () =>
          new Promise<void>((resolve) => {
            const p = player();
            const f = queue.shift();
            if (!p || !f) return resolve();
            const c = spawn(p, [f], { stdio: "ignore" });
            c.once("exit", () => resolve());
            c.once("error", () => resolve());
          }),
      );
    },
    done: () => busy,
  };
}

function fromDataUrl(d: string, dir: string, name: string): string {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(d);
  const ext = m?.[1]?.includes("ogg") ? "ogg" : m?.[1]?.includes("mpeg") ? "mp3" : "wav";
  const path = join(dir, `${name}.${ext}`);
  writeFileSync(path, Buffer.from(m?.[2] ?? "", "base64"), { mode: 0o600 });
  return path;
}

// ------------------------------------------------------------- the feature

const SpeakInput = z.object({
  text: z.string().min(1).max(4000),
  mode: Mode.default("sakha"),
  format: z.enum(["wav", "ogg"]).default("wav"),
});

const status = (e: unknown) => (e instanceof Unheard ? 422 : e instanceof z.ZodError ? 400 : 500);

export const voice: Feature = {
  name: "voice",

  routes(app, ctx) {
    app.post("/api/talk", async (c) => {
      const b = TalkInput.parse(await c.req.json().catch(() => ({})));
      if (!b.stream) {
        try {
          return c.json(await talk(ctx, b));
        } catch (e) {
          if (e instanceof Unheard) return c.json({ error: e.message }, 422);
          throw e;
        }
      }
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async start(ctl) {
          const send = (ev: TalkEvent) => ctl.enqueue(enc.encode(`${JSON.stringify(ev)}\n`));
          try {
            const r = await talk(ctx, b, send);
            send({ type: "done", ...r, audio: null });
          } catch (e) {
            send({ type: "error", error: e instanceof Error ? e.message : String(e) });
          }
          ctl.close();
        },
      });
      return new Response(body, {
        headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" },
      });
    });

    app.post("/api/speak", async (c) => {
      const b = SpeakInput.parse(await c.req.json().catch(() => ({})));
      const s = await say(engines(), b.text, b.mode, b.format);
      return c.json({
        audio: dataUrl(s.path),
        mode: b.mode,
        voice: s.voice,
        lang: s.lang,
        ms: s.ms,
      });
    });

    app.post("/api/voice/parse", async (c) => {
      try {
        return c.json(
          await parseSpoken(ctx, ParseInput.parse(await c.req.json().catch(() => ({})))),
        );
      } catch (e) {
        if (e instanceof Unheard) return c.json({ error: e.message }, status(e));
        throw e;
      }
    });

    app.get("/api/voice/status", (c) => c.json(voiceStatus()));
  },

  tools(server, ctx) {
    server.registerTool(
      "sarathi_speak",
      {
        description:
          "Say something aloud on the laptop in Sārathi's voice (a persona mode picks the voice: sakha, guru, acharya, yoddha). For short spoken notes to the user, not long text.",
        inputSchema: { text: z.string().min(1).max(1000), mode: Mode.optional() },
      },
      wrap(async ({ text, mode }: { text: string; mode?: z.infer<typeof Mode> }) => {
        const s = await say(engines(), text, mode ?? "sakha", "wav");
        const q = playQueue();
        q.push(s.path);
        await q.done();
        ctx.log(`voice: said ${text.length} chars as ${mode ?? "sakha"}`);
        return `said (${s.voice}, ${s.ms} ms to make)`;
      }),
    );
  },

  async start(ctx) {
    let e: Engines;
    try {
      e = engines();
    } catch (err) {
      ctx.log(`voice: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (e.cfg.warm) {
      // resident engines, loaded in the background: the first talk is as fast as the rest
      void e.hear.warm().catch((err) => ctx.log(`voice: hearing not warm: ${String(err)}`));
      void e.speak.warm().catch(() => {});
    }
    return () => {
      current?.hear.stop();
      current?.speak.stop();
    };
  },

  cli(program) {
    const port = Number(process.env.SARATHI_PORT ?? 4317);
    const base = `http://127.0.0.1:${port}`;
    const tty = process.stdout.isTTY;
    const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
    const blue = (s: string) => (tty ? `\x1b[38;5;75m${s}\x1b[0m` : s);
    const post = (path: string, body: unknown) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).catch(() => {
        throw new Error(`the daemon isn't answering on ${base} (systemctl --user start sarathi)`);
      });

    const record = async (): Promise<string | null> => {
      const rec = which("pw-record") ? "pw-record" : which("arecord") ? "arecord" : null;
      if (!rec)
        throw new Error(
          "nothing to record with: install pipewire (pw-record) or alsa-utils (arecord)",
        );
      const rl = createInterface({ input: process.stdin });
      const line = () => new Promise<string>((res) => rl.once("line", res));
      process.stdout.write(dim("Enter to start speaking (q Enter to quit) "));
      if ((await line()).trim() === "q") {
        rl.close();
        return null;
      }
      const file = join(tmpdir(), `sarathi-talk-${process.pid}.wav`);
      const args =
        rec === "pw-record"
          ? ["--rate", "16000", "--channels", "1", "--format", "s16", file]
          : ["-q", "-f", "S16_LE", "-r", "16000", "-c", "1", file];
      const child = spawn(rec, args, { stdio: "ignore" });
      process.stdout.write(blue("● listening… Enter to send "));
      await line();
      rl.close();
      child.kill("SIGTERM");
      await new Promise((r) => child.once("exit", r));
      return file;
    };

    const converse = async (body: Record<string, unknown>, play: boolean) => {
      const r = await post("/api/talk", { ...body, stream: true, speak: play });
      if (!r.ok || !r.body) throw new Error(`talk: ${r.status} ${await r.text()}`);
      const dir = join(tmpdir(), `sarathi-say-${process.pid}`);
      const { mkdirSync } = await import("node:fs");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const q = playQueue();
      const lines = createInterface({
        input: (await import("node:stream")).Readable.fromWeb(r.body as never),
      });
      for await (const l of lines) {
        if (!l.trim()) continue;
        const ev = JSON.parse(l) as TalkEvent;
        if (ev.type === "transcript")
          console.log(`\n${dim("you:")} ${ev.transcript} ${dim(`(${ev.ms} ms)`)}`);
        else if (ev.type === "reply")
          console.log(
            `${blue(`sārathi (${ev.mode}):`)} ${ev.reply}${ev.verse ? dim(`  [${ev.verse}]`) : ""}`,
          );
        else if (ev.type === "audio") q.push(fromDataUrl(ev.audio, dir, `part-${ev.part}`));
        else if (ev.type === "done")
          console.log(
            dim(
              `heard ${ev.ms.stt} ms · thought ${ev.ms.chat} ms · first audio at ${ev.ms.firstAudio ?? "–"} ms`,
            ),
          );
        else if (ev.type === "error") throw new Error(ev.error);
      }
      await q.done();
      rmSync(dir, { recursive: true, force: true });
    };

    program
      .command("talk")
      .description(
        "Talk to Sārathi: Enter to start, Enter to send; the answer is spoken (--text to type)",
      )
      .option("-t, --text <words>", "say it in text instead of speaking")
      .option("-m, --mode <mode>", "speak the answer in this mode (sakha, guru, acharya, yoddha)")
      .option("--quiet", "don't play the answer")
      .action(async (o: { text?: string; mode?: string; quiet?: boolean }) => {
        try {
          const mode = o.mode ? Mode.parse(o.mode) : undefined;
          if (o.text) return await converse({ text: o.text, ...(mode ? { mode } : {}) }, !o.quiet);
          for (;;) {
            const file = await record();
            if (!file) return;
            const { readFileSync } = await import("node:fs");
            const audio = `data:audio/wav;base64,${readFileSync(file).toString("base64")}`;
            rmSync(file, { force: true });
            await converse({ audio, ...(mode ? { mode } : {}) }, !o.quiet).catch((e) =>
              console.error(`sarathi: ${e instanceof Error ? e.message : String(e)}`),
            );
          }
        } catch (e) {
          console.error(`sarathi: ${e instanceof Error ? e.message : String(e)}`);
          process.exitCode = 1;
        }
      });

    const v = program.command("voice").description("Sārathi's voice: engines, latency, a test");
    v.command("status")
      .description(
        "Which speech engines are installed and running, and how fast the last talks were",
      )
      .option("--json", "as JSON")
      .action(async (o: { json?: boolean }) => {
        try {
          const r = await fetch(`${base}/api/voice/status`).catch(() => null);
          if (!r?.ok) console.error(dim("(daemon not answering: the local view)"));
          const s = r?.ok ? ((await r.json()) as ReturnType<typeof voiceStatus>) : voiceStatus();
          if (o.json) return console.log(JSON.stringify(s, null, 1));
          const line = (
            name: string,
            x: { engine: string; ok: boolean; why?: string; resident: boolean } | null,
          ) =>
            console.log(
              `${name}  ${x ? `${x.ok ? "✓" : "✗"} ${x.engine}${x.resident ? dim(" (resident)") : ""}${x.why ? `  ${x.why}` : ""}` : "✗ not configured"}`,
            );
          line("hearing ", s.stt);
          line("speaking", s.tts);
          console.log(
            `record  ${s.tools.record ?? "✗"} · play ${s.tools.play ?? "✗"} · ffmpeg ${s.tools.ffmpeg ? "✓" : "✗"}`,
          );
          console.log(
            `config  ${s.config.path}${s.config.exists ? "" : dim(" (not there: the defaults)")}${s.config.error ? `  ✗ ${s.config.error}` : ""}`,
          );
          const m = s.latency.median;
          console.log(
            m
              ? `latency (median of ${s.latency.recent.length}): hear ${m.stt} ms · think ${m.chat} ms · speak ${m.tts} ms · first audio ${m.firstAudio ?? "–"} ms`
              : dim("no talks yet since the daemon started"),
          );
        } catch (e) {
          console.error(`sarathi: ${e instanceof Error ? e.message : String(e)}`);
          process.exitCode = 1;
        }
      });
    v.command("say <text...>")
      .description("Say something in a mode's voice (a test of the speaking side)")
      .option("-m, --mode <mode>", "sakha, guru, acharya or yoddha", "sakha")
      .action(async (words: string[], o: { mode: string }) => {
        try {
          const r = await post("/api/speak", { text: words.join(" "), mode: Mode.parse(o.mode) });
          const j = (await r.json()) as {
            audio?: string;
            ms?: number;
            voice?: string;
            error?: string;
          };
          if (!j.audio) throw new Error(j.error ?? `speak: ${r.status}`);
          const dir = tmpdir();
          const f = fromDataUrl(j.audio, dir, `sarathi-say-${process.pid}`);
          console.log(dim(`${j.voice} · made in ${j.ms} ms`));
          const q = playQueue();
          q.push(f);
          await q.done();
          rmSync(f, { force: true });
        } catch (e) {
          console.error(`sarathi: ${e instanceof Error ? e.message : String(e)}`);
          process.exitCode = 1;
        }
      });
  },
};
