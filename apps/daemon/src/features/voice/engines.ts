/**
 * The engines: hearing (whisper.cpp, or any /audio/transcriptions API) and
 * speaking (Piper, or any /audio/speech API: OpenAI's, Kokoro-FastAPI…),
 * plus ffmpeg for the clips. Local engines stay resident once started (a
 * whisper-server with its model loaded, one Piper process with its voices),
 * so a talk pays for thinking, not for loading.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  cleanTranscript,
  type Mode,
  type PiperVoice,
  piperModel,
  type SttConfig,
  speakable,
  type TtsConfig,
  voiceFor,
} from "./config.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The worker is Python and isn't compiled: from dist/ it's read from src/. */
export const PIPER_WORKER = [
  join(HERE, "piper_worker.py"),
  join(HERE, "../../../src/features/voice/piper_worker.py"),
].find(existsSync) as string;

/** A command on PATH (plus ~/.local/bin, which a user service's PATH often lacks), or an absolute path. */
export function which(cmd: string): string | null {
  if (cmd.includes("/")) return existsSync(cmd) ? cmd : null;
  const home = process.env.HOME ?? "";
  const dirs = [...(process.env.PATH ?? "").split(delimiter), join(home, ".local/bin")];
  for (const d of dirs) {
    const p = join(d, cmd);
    if (d && existsSync(p)) return p;
  }
  return null;
}

const run = (cmd: string, args: string[], timeoutMs = 60_000) =>
  new Promise<string>((resolve, reject) =>
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 16 << 20 }, (e, out, err) =>
      e ? reject(new Error(`${cmd}: ${(err || e.message).trim().slice(-400)}`)) : resolve(out),
    ),
  );

// ------------------------------------------------------------------ ffmpeg

/** Any clip (webm, ogg, m4a, wav…) to 16 kHz mono 16-bit WAV, what whisper wants. */
export async function toWav16k(input: string, out: string): Promise<number> {
  await run("ffmpeg", [
    "-nostdin",
    "-loglevel",
    "error",
    "-y",
    "-i",
    input,
    "-ar",
    "16000",
    "-ac",
    "1",
    "-c:a",
    "pcm_s16le",
    out,
  ]);
  return wavSeconds(out);
}

/** Seconds in a 16-bit mono WAV (from its size; good enough for a limit). */
export function wavSeconds(path: string, rate = 16000): number {
  return Math.max(0, statSync(path).size - 44) / (rate * 2);
}

/** A reply's WAV to Ogg/Opus: ~20× smaller, for the phone (ekatva bodies are capped at 1 MB). */
export async function toOgg(input: string, out: string): Promise<void> {
  await run("ffmpeg", [
    "-nostdin",
    "-loglevel",
    "error",
    "-y",
    "-i",
    input,
    "-c:a",
    "libopus",
    "-b:a",
    "32k",
    "-application",
    "voip",
    out,
  ]);
}

export function dataUrl(path: string): string {
  const type = path.endsWith(".ogg")
    ? "audio/ogg"
    : path.endsWith(".mp3")
      ? "audio/mpeg"
      : "audio/wav";
  return `data:${type};base64,${readFileSync(path).toString("base64")}`;
}

const keyOf = (file?: string): string | undefined =>
  file && existsSync(file) ? readFileSync(file, "utf8").trim() : undefined;

// ------------------------------------------------------------------ hearing

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => (typeof a === "object" && a ? resolve(a.port) : reject(new Error("no port"))));
    });
  });
}

/** whisper-server, started once and kept (the model stays in memory). */
class WhisperServer {
  private proc: ChildProcess | null = null;
  private ready: Promise<string> | null = null;
  constructor(private cfg: Extract<SttConfig, { kind: "whisper-cpp" }>) {}

  url(): Promise<string> {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const bin = which(this.cfg.server);
      if (!bin) throw new Error(`${this.cfg.server} isn't installed`);
      const port = await freePort();
      const args = [
        "-m",
        this.cfg.model,
        "-t",
        String(this.cfg.threads),
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "-l",
        this.cfg.language,
        ...this.cfg.args,
      ];
      const p = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
      this.proc = p;
      let err = "";
      p.stderr?.on("data", (b: Buffer) => {
        err = (err + b.toString()).slice(-1000);
      });
      let gone: string | null = null;
      p.once("exit", (code) => {
        gone = `whisper-server stopped (${code}): ${err.trim().split("\n").pop() ?? ""}`;
        if (this.proc === p) {
          this.proc = null;
          this.ready = null;
        }
      });
      // Its "listening" line is printf'd into a pipe (buffered): ask /health
      // instead, only while it starts (the model loads first).
      const url = `http://127.0.0.1:${port}`;
      const until = Date.now() + 180_000;
      while (Date.now() < until) {
        if (gone) throw new Error(gone);
        const ok = await fetch(`${url}/health`)
          .then((r) => r.ok)
          .catch(() => false);
        if (ok) return url;
        await new Promise((r) => setTimeout(r, 250));
      }
      p.kill();
      this.proc = null;
      throw new Error("whisper-server didn't start in 180 s");
    })();
    this.ready.catch(() => {
      this.ready = null;
    });
    return this.ready;
  }

  async transcribe(wav: string): Promise<string> {
    const base = await this.url();
    const form = new FormData();
    form.set("file", new Blob([readFileSync(wav)], { type: "audio/wav" }), "clip.wav");
    form.set("response_format", "json");
    form.set("temperature", "0");
    form.set("language", this.cfg.language);
    if (this.cfg.prompt) form.set("prompt", this.cfg.prompt);
    const r = await fetch(`${base}/inference`, { method: "POST", body: form });
    if (!r.ok) throw new Error(`whisper-server: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { text?: string; error?: string };
    if (j.error) throw new Error(`whisper-server: ${j.error}`);
    return cleanTranscript(j.text ?? "");
  }

  running(): boolean {
    return this.proc !== null;
  }
  stop(): void {
    this.proc?.kill();
    this.proc = null;
    this.ready = null;
  }
}

export interface Hearing {
  engine: string;
  transcribe(wav: string): Promise<string>;
  warm(): Promise<void>;
  stop(): void;
  installed(): { ok: boolean; why?: string };
  resident(): boolean;
}

export function hearing(cfg: SttConfig): Hearing {
  if (cfg.kind === "openai") {
    return {
      engine: `openai-compatible ${cfg.model}`,
      async transcribe(wav) {
        const form = new FormData();
        form.set("file", new Blob([readFileSync(wav)], { type: "audio/wav" }), "clip.wav");
        form.set("model", cfg.model);
        if (cfg.language) form.set("language", cfg.language);
        if (cfg.prompt) form.set("prompt", cfg.prompt);
        const key = keyOf(cfg.keyFile);
        const r = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/audio/transcriptions`, {
          method: "POST",
          body: form,
          headers: key ? { authorization: `Bearer ${key}` } : {},
        });
        if (!r.ok) throw new Error(`speech to text: ${r.status} ${(await r.text()).slice(0, 200)}`);
        return cleanTranscript(((await r.json()) as { text?: string }).text ?? "");
      },
      async warm() {},
      stop() {},
      installed: () =>
        cfg.keyFile && !existsSync(cfg.keyFile)
          ? { ok: false, why: `no key at ${cfg.keyFile}` }
          : { ok: true },
      resident: () => false,
    };
  }
  const server = new WhisperServer(cfg);
  const cli = async (wav: string) => {
    const bin = which(cfg.bin);
    if (!bin) throw new Error(`${cfg.bin} isn't installed`);
    const out = await run(
      bin,
      [
        "-m",
        cfg.model,
        "-f",
        wav,
        "-l",
        cfg.language,
        "-t",
        String(cfg.threads),
        "-nt",
        "-np",
        ...(cfg.prompt ? ["--prompt", cfg.prompt] : []),
        ...cfg.args,
      ],
      300_000,
    );
    return cleanTranscript(out);
  };
  return {
    engine: `whisper.cpp ${cfg.model.split("/").pop()}`,
    async transcribe(wav) {
      if (cfg.resident && which(cfg.server)) {
        try {
          return await server.transcribe(wav);
        } catch (e) {
          if (server.running()) throw e;
          // the server couldn't start: one process for this clip instead
        }
      }
      return cli(wav);
    },
    async warm() {
      if (cfg.resident && which(cfg.server)) await server.url();
    },
    stop: () => server.stop(),
    installed() {
      if (!existsSync(cfg.model)) return { ok: false, why: `no model at ${cfg.model}` };
      if (!which(cfg.bin) && !which(cfg.server))
        return { ok: false, why: `${cfg.bin} isn't installed` };
      return { ok: true };
    },
    resident: () => server.running(),
  };
}

// ------------------------------------------------------------------ speaking

/** One resident Piper process; requests go one at a time, each answered by id. */
class PiperWorker {
  private proc: ChildProcess | null = null;
  private next = 1;
  private waiting = new Map<
    number,
    {
      resolve: (v: { ms: number; seconds: number }) => void;
      reject: (e: Error) => void;
      part?: (p: string) => void;
    }
  >();
  constructor(private python: string) {}

  private start(): ChildProcess {
    if (this.proc) return this.proc;
    const p = spawn(this.python, ["-I", PIPER_WORKER], { stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    p.stderr?.on("data", (b: Buffer) => {
      err = (err + b.toString()).slice(-2000);
    });
    createInterface({ input: p.stdout as NodeJS.ReadableStream }).on("line", (line) => {
      let m: {
        id?: number;
        ok?: boolean;
        part?: number;
        path?: string;
        error?: string;
        ms?: number;
        seconds?: number;
      };
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      const w = m.id !== undefined ? this.waiting.get(m.id) : undefined;
      if (!w) return;
      if (m.part !== undefined && m.path) return w.part?.(m.path);
      this.waiting.delete(m.id as number);
      if (m.ok) w.resolve({ ms: m.ms ?? 0, seconds: m.seconds ?? 0 });
      else w.reject(new Error(`piper: ${m.error ?? "failed"}`));
    });
    p.once("exit", (code) => {
      this.proc = null;
      for (const w of this.waiting.values())
        w.reject(new Error(`piper stopped (${code}): ${err.trim().slice(-300)}`));
      this.waiting.clear();
    });
    p.once("error", () => {});
    this.proc = p;
    return p;
  }

  say(
    req: {
      text: string;
      model: string;
      speaker?: number | undefined;
      length?: number | undefined;
      noise?: number | undefined;
      noiseW?: number | undefined;
      out: string;
    },
    part?: (path: string) => void,
  ) {
    const p = this.start();
    const id = this.next++;
    return new Promise<{ ms: number; seconds: number }>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, ...(part ? { part } : {}) });
      p.stdin?.write(`${JSON.stringify({ id, ...req, sentences: Boolean(part) })}\n`);
    });
  }
  running(): boolean {
    return this.proc !== null;
  }
  stop(): void {
    this.proc?.kill();
    this.proc = null;
  }
}

export interface Speaking {
  engine: string;
  /** writes the reply as WAV (or the API's format) at `out`; `part` gets each sentence's file as it's ready (Piper) */
  speak(
    text: string,
    mode: Mode | string,
    out: string,
    part?: (path: string) => void,
  ): Promise<{ voice: string; lang: string; seconds: number; path: string }>;
  warm(): Promise<void>;
  stop(): void;
  installed(): { ok: boolean; why?: string };
  resident(): boolean;
}

export function speaking(cfg: TtsConfig): Speaking {
  if (cfg.kind === "piper") {
    const worker = new PiperWorker(cfg.python);
    return {
      engine: "piper",
      async speak(text, mode, out, part) {
        const { voice, lang } = voiceFor<PiperVoice>(cfg.voices, mode, text);
        const model = piperModel(cfg.voicesDir, voice.model);
        if (!existsSync(model)) throw new Error(`no Piper voice at ${model}`);
        const say = lang === "en" ? speakable(text) : text.replace(/\*\*?|`/g, "").trim();
        if (!say) throw new Error("nothing to say");
        const r = await worker.say(
          {
            text: say,
            model,
            speaker: voice.speaker,
            length: voice.length,
            noise: voice.noise,
            noiseW: voice.noiseW,
            out,
          },
          part,
        );
        return {
          voice: `${voice.model}${voice.speaker !== undefined ? `#${voice.speaker}` : ""}`,
          lang,
          seconds: r.seconds,
          path: out,
        };
      },
      async warm() {
        // load the voices now: one silent-ish word per model
        const seen = new Set<string>();
        for (const set of Object.values(cfg.voices)) {
          for (const v of [set?.en, set?.hi]) {
            if (!v) continue;
            const model = piperModel(cfg.voicesDir, v.model);
            if (seen.has(model) || !existsSync(model)) continue;
            seen.add(model);
            await worker
              .say({
                text: v === set?.hi ? "नमस्ते" : "Hello.",
                model,
                out: join(tmpdir(), `sarathi-warm-${process.pid}.wav`),
              })
              .catch(() => {});
          }
        }
      },
      stop: () => worker.stop(),
      installed() {
        if (!existsSync(cfg.python))
          return { ok: false, why: `no Python with piper-tts at ${cfg.python}` };
        const missing = Object.values(cfg.voices)
          .flatMap((s) => [s?.en, s?.hi])
          .filter((v): v is PiperVoice => Boolean(v))
          .map((v) => piperModel(cfg.voicesDir, v.model))
          .filter((m) => !existsSync(m));
        return missing.length
          ? { ok: false, why: `missing voices: ${[...new Set(missing)].join(", ")}` }
          : { ok: true };
      },
      resident: () => worker.running(),
    };
  }
  return {
    engine: `${cfg.kind} ${cfg.model}`,
    async speak(text, mode, out) {
      const { voice, lang } = voiceFor(cfg.voices, mode, text);
      const key = keyOf(cfg.keyFile);
      const r = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/audio/speech`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(key ? { authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify({
          model: cfg.model,
          voice: voice.voice,
          input: speakable(text),
          response_format: cfg.format,
          ...(voice.speed ? { speed: voice.speed } : {}),
        }),
      });
      if (!r.ok) throw new Error(`text to speech: ${r.status} ${(await r.text()).slice(0, 200)}`);
      const path =
        cfg.format === "wav" ? out : out.replace(/\.wav$/, cfg.format === "mp3" ? ".mp3" : ".ogg");
      writeFileSync(path, Buffer.from(await r.arrayBuffer()), { mode: 0o600 });
      return { voice: voice.voice, lang, seconds: 0, path };
    },
    async warm() {},
    stop() {},
    installed: () =>
      cfg.keyFile && !existsSync(cfg.keyFile)
        ? { ok: false, why: `no key at ${cfg.keyFile}` }
        : { ok: true },
    resident: () => false,
  };
}
