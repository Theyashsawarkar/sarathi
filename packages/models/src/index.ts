/**
 * One model layer for every AI job (chat, plan, vision, image, speech…).
 * Nothing above this file names a provider: a job is a list of targets
 * tried in order, each a provider plus a model, set in
 * ~/.config/sarathi/models.json. Two kinds of provider cover them all:
 *
 * - "openai": any OpenAI-compatible HTTP API (OpenRouter, OpenAI, Gemini's
 *   OpenAI endpoint, Groq, Ollama, llama.cpp, vLLM…). The key is read from a
 *   file, never from the config itself.
 * - "cli": an agent CLI that takes a prompt on stdin and prints the answer
 *   (claude -p, codex exec, gemini -p, llm…).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export type Role = "system" | "user" | "assistant";
export type Part = { type: "text"; text: string } | { type: "image"; url: string };
export interface Message {
  role: Role;
  content: string | Part[];
}

export interface Request {
  messages: Message[];
  /** Ask for a JSON object back. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  /** Ask for pictures back (image generation); the result carries them in `images`. */
  wantImages?: boolean;
}

export interface Result {
  text: string;
  provider: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  ms: number;
  /** pictures the model made, as data URLs (only when `wantImages` was asked) */
  images?: string[];
}

/** What `Models.image` gives back: one picture, ready to save. */
export interface ImageResult {
  dataUrl: string;
  mime: string;
  bytes: Buffer;
  /** any words the model sent with it */
  text: string;
  provider: string;
  model: string;
  costUsd?: number;
  ms: number;
}

export interface Call {
  job: string;
  provider: string;
  model: string;
  ms: number;
  ok: boolean;
  error?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
}

const OpenAIProvider = z.object({
  kind: z.literal("openai"),
  baseUrl: z.string().url(),
  /** a file holding the key (0600, outside any repo); none for local servers */
  keyFile: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
});
const CliProvider = z.object({
  kind: z.literal("cli"),
  command: z.string(),
  args: z.array(z.string()).default([]),
  timeoutMs: z.number().int().positive().default(180_000),
  /**
   * Arguments used only when a request has images, which are written to a
   * private temp folder first: "{dir}" is that folder, and an argument list
   * holding "{file}" is repeated once per image. A flag here replaces the
   * same flag (and its value) in `args`. Without it, the CLI can't see images.
   */
  imageArgs: z.array(z.string()).optional(),
});
/** Google's Gemini API (generateContent): text, JSON, images in and pictures out. */
const GeminiProvider = z.object({
  kind: z.literal("gemini"),
  baseUrl: z.string().url().default("https://generativelanguage.googleapis.com/v1beta"),
  keyFile: z.string(),
  /** USD per million tokens per model, for the daily cap ({ in, out }); unknown models count 0 */
  prices: z.record(z.string(), z.object({ in: z.number(), out: z.number() })).optional(),
});
const ProviderConfig = z.discriminatedUnion("kind", [OpenAIProvider, CliProvider, GeminiProvider]);
export type ProviderConfig = z.infer<typeof ProviderConfig>;

/** "provider" or "provider:model". */
const Target = z.string().min(1);

export const ModelsConfig = z.object({
  providers: z.record(z.string(), ProviderConfig),
  jobs: z.record(z.string(), z.array(Target).min(1)),
  /** Stop paid calls for the day once this much is spent. */
  dailyUsdCap: z.number().positive().default(1),
});
export type ModelsConfig = z.infer<typeof ModelsConfig>;

const cfgDir = (env: NodeJS.ProcessEnv) =>
  join(env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "sarathi");

/**
 * The defaults: Gemini (its own API) first when its key exists, then OpenRouter, then the local
 * Claude Code; Codex and Gemini CLI as fallbacks when installed.
 */
export function defaultConfig(env: NodeJS.ProcessEnv = process.env): ModelsConfig {
  const dir = cfgDir(env);
  return {
    providers: {
      // Gemini's own API (key in ~/.config/sarathi/gemini.key): the first choice for every job.
      google: {
        kind: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        keyFile: join(dir, "gemini.key"),
      },
      openrouter: {
        kind: "openai",
        baseUrl: "https://openrouter.ai/api/v1",
        keyFile: join(dir, "openrouter.key"),
        headers: { "X-Title": "Sarathi" },
      },
      claude: {
        kind: "cli",
        command: "claude",
        // Text only: no tools, no MCP servers, no saved session.
        args: [
          "-p",
          "--output-format",
          "text",
          "--strict-mcp-config",
          "--tools",
          "",
          "--no-session-persistence",
        ],
        // With images only: the Read tool, confined to the temp folder holding them.
        imageArgs: ["--tools", "Read", "--add-dir", "{dir}"],
        timeoutMs: 180_000,
      },
      codex: {
        kind: "cli",
        command: "codex",
        args: ["exec", "-"],
        imageArgs: ["--image", "{file}"],
        timeoutMs: 180_000,
      },
      gemini: { kind: "cli", command: "gemini", args: ["-p", ""], timeoutMs: 180_000 },
      ollama: { kind: "openai", baseUrl: "http://127.0.0.1:11434/v1" },
    },
    jobs: {
      chat: [
        "google:gemini-3.5-flash",
        "openrouter:anthropic/claude-sonnet-4.5",
        "claude",
        "codex",
        "gemini",
      ],
      plan: [
        "google:gemini-3.5-flash",
        "claude",
        "codex",
        "gemini",
        "openrouter:anthropic/claude-sonnet-4.5",
      ],
      extract: ["google:gemini-3.5-flash", "openrouter:google/gemini-2.5-flash", "claude"],
      vision: ["google:gemini-3.5-flash", "openrouter:google/gemini-2.5-flash", "claude"],
      // Darśana's pictures: Gemini's image models (direct first, then through OpenRouter).
      image: [
        "google:gemini-3.1-flash-image",
        "openrouter:google/gemini-3.1-flash-image",
        "openrouter:google/gemini-2.5-flash-image",
      ],
    },
    dailyUsdCap: 1,
  };
}

/** Reads models.json over the defaults (its providers and jobs replace the default ones by name). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ModelsConfig {
  const base = defaultConfig(env);
  const file = join(cfgDir(env), "models.json");
  if (!existsSync(file)) return base;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<ModelsConfig>;
  return ModelsConfig.parse({
    providers: { ...base.providers, ...(raw.providers ?? {}) },
    jobs: { ...base.jobs, ...(raw.jobs ?? {}) },
    dailyUsdCap: raw.dailyUsdCap ?? base.dailyUsdCap,
  });
}

/** Why a provider can't be used right now (no key, no command), or null. */
export function unavailable(p: ProviderConfig, which: (cmd: string) => boolean): string | null {
  if (p.kind === "openai" || p.kind === "gemini") {
    if (p.keyFile && !existsSync(p.keyFile)) return `no key at ${p.keyFile}`;
    return null;
  }
  return which(p.command) ? null : `${p.command} isn't installed`;
}

function onPath(cmd: string): boolean {
  if (cmd.includes("/")) return existsSync(cmd);
  return (process.env.PATH ?? "").split(":").some((d) => d && existsSync(join(d, cmd)));
}

/**
 * Flattens messages into one prompt for a CLI agent. `files` maps an image's
 * URL to the local file it was written to (so the agent can open it).
 */
export function promptOf(
  messages: Message[],
  json?: boolean,
  files: Map<string, string> = new Map(),
): string {
  const text = (c: Message["content"]) =>
    typeof c === "string"
      ? c
      : c
          .map((p) => {
            if (p.type === "text") return p.text;
            const f = files.get(p.url);
            return f ? `[image file: ${f} (open it with your Read tool)]` : `[image: ${p.url}]`;
          })
          .join("\n");
  const out: string[] = [];
  for (const m of messages) {
    const label =
      m.role === "system" ? "INSTRUCTIONS" : m.role === "user" ? "USER" : "YOU (earlier)";
    out.push(`### ${label}\n${text(m.content)}`);
  }
  if (json) out.push("### FORMAT\nAnswer with one JSON object only, no prose and no code fence.");
  return out.join("\n\n");
}

/** One call to Gemini's own API. Images go inline; pictures come back as data URLs. */
async function callGemini(
  name: string,
  p: z.infer<typeof GeminiProvider>,
  model: string,
  req: Request,
  fetchImpl: typeof fetch,
): Promise<Result> {
  const t0 = Date.now();
  const parts = (c: Message["content"]) =>
    (typeof c === "string" ? [{ type: "text" as const, text: c }] : c).map((x) => {
      if (x.type === "text") return { text: x.text };
      const m = /^data:([^;,]+);base64,(.*)$/s.exec(x.url);
      if (!m) throw new Error(`${name} takes pictures as data URLs only`);
      return { inlineData: { mimeType: m[1], data: m[2] } };
    });
  const system = req.messages.filter((m) => m.role === "system");
  const body = {
    ...(system.length
      ? { systemInstruction: { parts: system.flatMap((m) => parts(m.content)) } }
      : {}),
    contents: req.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: parts(m.content) })),
    generationConfig: {
      ...(req.json ? { responseMimeType: "application/json" } : {}),
      ...(req.maxTokens ? { maxOutputTokens: req.maxTokens } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.wantImages ? { responseModalities: ["IMAGE", "TEXT"] } : {}),
    },
  };
  const r = await fetchImpl(
    `${p.baseUrl.replace(/\/$/, "")}/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": readFileSync(p.keyFile, "utf8").trim(),
      },
      body: JSON.stringify(body),
      ...(req.signal ? { signal: req.signal } : {}),
    },
  );
  if (!r.ok) throw new Error(`${name} answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = (await r.json()) as {
    candidates?: {
      content?: {
        parts?: {
          text?: string;
          thought?: boolean;
          inlineData?: { mimeType?: string; data?: string };
        }[];
      };
      finishReason?: string;
    }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    promptFeedback?: { blockReason?: string };
  };
  if (j.promptFeedback?.blockReason)
    throw new Error(`${name} refused: ${j.promptFeedback.blockReason}`);
  const out = j.candidates?.[0]?.content?.parts ?? [];
  const text = out
    .filter((x) => typeof x.text === "string" && !x.thought)
    .map((x) => x.text)
    .join("");
  const images = out
    .filter((x) => x.inlineData?.data && x.inlineData.mimeType?.startsWith("image/"))
    .map((x) => `data:${x.inlineData!.mimeType};base64,${x.inlineData!.data}`);
  if (req.wantImages) {
    if (!images.length)
      throw new Error(
        `${name} sent no picture${text.trim() ? `: ${text.trim().slice(0, 200)}` : ""}`,
      );
  } else if (!text.trim())
    throw new Error(`${name} sent no text (${j.candidates?.[0]?.finishReason ?? "no answer"})`);
  const inT = j.usageMetadata?.promptTokenCount;
  const outT = j.usageMetadata?.candidatesTokenCount;
  const price = p.prices?.[model];
  return {
    text,
    ...(req.wantImages ? { images } : {}),
    provider: name,
    model,
    ms: Date.now() - t0,
    ...(inT !== undefined ? { inputTokens: inT } : {}),
    ...(outT !== undefined ? { outputTokens: outT } : {}),
    ...(price && inT !== undefined && outT !== undefined
      ? { costUsd: (inT * price.in + outT * price.out) / 1e6 }
      : {}),
  };
}

async function callOpenAI(
  name: string,
  p: z.infer<typeof OpenAIProvider>,
  model: string,
  req: Request,
  fetchImpl: typeof fetch,
): Promise<Result> {
  const t0 = Date.now();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(p.headers ?? {}),
  };
  if (p.keyFile) headers.authorization = `Bearer ${readFileSync(p.keyFile, "utf8").trim()}`;
  const body = {
    model,
    messages: req.messages.map((m) => ({
      role: m.role,
      content:
        typeof m.content === "string"
          ? m.content
          : m.content.map((x) =>
              x.type === "text" ? x : { type: "image_url", image_url: { url: x.url } },
            ),
    })),
    ...(req.json ? { response_format: { type: "json_object" } } : {}),
    ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.wantImages ? { modalities: ["image", "text"] } : {}),
    usage: { include: true },
  };
  const r = await fetchImpl(`${p.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    ...(req.signal ? { signal: req.signal } : {}),
  });
  if (!r.ok) throw new Error(`${name} answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = (await r.json()) as {
    choices?: {
      message?: {
        content?: string | null;
        images?: { image_url?: { url?: string } }[];
      };
    }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  };
  const msg = j.choices?.[0]?.message;
  const text = msg?.content ?? "";
  const images = (msg?.images ?? [])
    .map((x) => x.image_url?.url)
    .filter((u): u is string => typeof u === "string" && u.startsWith("data:image/"));
  if (req.wantImages) {
    if (!images.length)
      throw new Error(
        `${name} sent no picture${text.trim() ? `: ${text.trim().slice(0, 200)}` : ""}`,
      );
  } else if (typeof text !== "string" || !text.trim()) throw new Error(`${name} sent no text`);
  return {
    text,
    ...(req.wantImages ? { images } : {}),
    provider: name,
    model,
    ms: Date.now() - t0,
    ...(j.usage?.prompt_tokens !== undefined ? { inputTokens: j.usage.prompt_tokens } : {}),
    ...(j.usage?.completion_tokens !== undefined
      ? { outputTokens: j.usage.completion_tokens }
      : {}),
    ...(j.usage?.cost !== undefined ? { costUsd: j.usage.cost } : {}),
  };
}

/** The data URLs among a request's images (the ones a CLI needs as files). */
function imagesOf(req: Request): string[] {
  const out: string[] = [];
  for (const m of req.messages)
    if (typeof m.content !== "string")
      for (const p of m.content) if (p.type === "image" && !out.includes(p.url)) out.push(p.url);
  return out;
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** Decodes a data URL; null when it isn't one. */
export function decodeDataUrl(url: string): { mime: string; bytes: Buffer } | null {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  const bytes = m[2] ? Buffer.from(m[3]!, "base64") : Buffer.from(decodeURIComponent(m[3]!));
  return { mime: m[1]!, bytes };
}

/**
 * The arguments for a CLI call with images: `imageArgs` filled in ("{dir}",
 * "{file}" once per file), each of its flags replacing the same flag in `args`.
 */
export function cliArgsWithImages(
  args: string[],
  imageArgs: string[],
  dir: string,
  files: string[],
) {
  const flags = new Set(imageArgs.filter((a) => a.startsWith("--")));
  const kept: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (flags.has(a)) {
      // drop the flag and its value (if the next one isn't a flag)
      if (i + 1 < args.length && !args[i + 1]!.startsWith("-")) i++;
      continue;
    }
    kept.push(a);
  }
  const extra = imageArgs.some((a) => a.includes("{file}"))
    ? files.flatMap((f) => imageArgs.map((a) => a.replaceAll("{file}", f).replaceAll("{dir}", dir)))
    : imageArgs.map((a) => a.replaceAll("{dir}", dir));
  // a trailing "-" (read the prompt from stdin) stays last
  if (kept[kept.length - 1] === "-") return [...kept.slice(0, -1), ...extra, "-"];
  return [...kept, ...extra];
}

function callCli(
  name: string,
  p: z.infer<typeof CliProvider>,
  model: string,
  req: Request,
): Promise<Result> {
  const t0 = Date.now();
  if (req.wantImages) return Promise.reject(new Error(`${name} can't make pictures`));
  let args = [...p.args];
  const urls = imagesOf(req);
  const files = new Map<string, string>();
  let dir: string | null = null;
  if (urls.length) {
    if (!p.imageArgs) return Promise.reject(new Error(`${name} can't see images (no imageArgs)`));
    dir = mkdtempSync(join(tmpdir(), "sarathi-img-"));
    urls.forEach((u, i) => {
      const d = decodeDataUrl(u);
      if (!d) return; // a web URL stays a URL in the prompt
      const f = join(dir!, `image-${i + 1}.${EXT[d.mime] ?? "png"}`);
      writeFileSync(f, d.bytes, { mode: 0o600 });
      files.set(u, f);
    });
    args = cliArgsWithImages(args, p.imageArgs, dir, [...files.values()]);
  }
  const cleanup = () => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  };
  if (model && p.command.endsWith("claude")) args.push("--model", model);
  return new Promise<Result>((resolve, reject) => {
    // Run outside any project, so no project files or settings are picked up.
    const child = spawn(p.command, args, { stdio: ["pipe", "pipe", "pipe"], cwd: homedir() });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`${name} took longer than ${p.timeoutMs} ms`));
    }, p.timeoutMs);
    req.signal?.addEventListener("abort", () => child.kill("SIGTERM"));
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || !out.trim())
        return reject(new Error(`${name} exited ${code}: ${err.trim().slice(0, 300)}`));
      resolve({ text: out.trim(), provider: name, model: model || "default", ms: Date.now() - t0 });
    });
    child.stdin.end(promptOf(req.messages, req.json, files));
  }).finally(cleanup);
}

export interface RouterOptions {
  config?: ModelsConfig;
  /** Every attempt, successful or not (the daemon writes model_calls). */
  onCall?: (c: Call) => void | Promise<void>;
  /** What paid calls have cost today, for the cap. */
  spentTodayUsd?: () => Promise<number>;
  fetch?: typeof fetch;
  which?: (cmd: string) => boolean;
  /** Extra providers by name, e.g. a fake in tests. */
  custom?: Record<string, (model: string, req: Request) => Promise<Result>>;
}

export class NoModelError extends Error {}

/** Runs AI jobs against their targets, in order, until one answers. */
export class Models {
  readonly config: ModelsConfig;
  constructor(private o: RouterOptions = {}) {
    this.config = o.config ?? loadConfig();
  }

  /** The targets for a job, with why each one can't be used (if it can't). */
  targets(job: string): { target: string; unavailable: string | null }[] {
    const list = this.config.jobs[job] ?? this.config.jobs.chat ?? [];
    return list.map((target) => {
      const name = target.split(":")[0] as string;
      if (this.o.custom?.[name]) return { target, unavailable: null };
      const p = this.config.providers[name];
      if (!p) return { target, unavailable: `no provider called ${name}` };
      return { target, unavailable: unavailable(p, this.o.which ?? onPath) };
    });
  }

  async run(job: string, req: Request): Promise<Result> {
    const errors: string[] = [];
    for (const { target, unavailable: why } of this.targets(job)) {
      if (why) {
        errors.push(`${target}: ${why}`);
        continue;
      }
      const i = target.indexOf(":");
      const name = i < 0 ? target : target.slice(0, i);
      const model = i < 0 ? "" : target.slice(i + 1);
      const p = this.config.providers[name];
      if ((p?.kind === "openai" || p?.kind === "gemini") && p.keyFile && this.o.spentTodayUsd) {
        const spent = await this.o.spentTodayUsd();
        if (spent >= this.config.dailyUsdCap) {
          errors.push(`${target}: today's cap of $${this.config.dailyUsdCap} is spent`);
          continue;
        }
      }
      const t0 = Date.now();
      try {
        const custom = this.o.custom?.[name];
        const r = custom
          ? await custom(model, req)
          : p?.kind === "openai"
            ? await callOpenAI(name, p, model, req, this.o.fetch ?? fetch)
            : p?.kind === "gemini"
              ? await callGemini(name, p, model, req, this.o.fetch ?? fetch)
              : await callCli(name, p as z.infer<typeof CliProvider>, model, req);
        await this.o.onCall?.({
          job,
          provider: r.provider,
          model: r.model,
          ms: r.ms,
          ok: true,
          ...(r.inputTokens !== undefined ? { inputTokens: r.inputTokens } : {}),
          ...(r.outputTokens !== undefined ? { outputTokens: r.outputTokens } : {}),
          ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}),
        });
        return r;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(`${target}: ${msg}`);
        await this.o.onCall?.({
          job,
          provider: name,
          model,
          ms: Date.now() - t0,
          ok: false,
          error: msg,
        });
        if (req.signal?.aborted) break;
      }
    }
    throw new NoModelError(`no model could do "${job}":\n${errors.join("\n")}`);
  }

  /**
   * Makes one picture (Darśana): the prompt plus the user's photos (data
   * URLs), on the job's targets in order. Says plainly when no image model
   * is set up.
   */
  async image(
    job: string,
    input: { prompt: string; images?: string[]; signal?: AbortSignal },
  ): Promise<ImageResult> {
    const ts = this.targets(job);
    if (ts.length && ts.every((t) => t.unavailable)) {
      const keyless = ts.find((t) => /^no key at /.test(t.unavailable ?? ""));
      throw new NoModelError(
        keyless
          ? `no image model is set up: add a key (Gemini or OpenRouter) at ${keyless.unavailable!.slice(10)}`
          : `no image model is set up: ${ts.map((t) => `${t.target}: ${t.unavailable}`).join("; ")}`,
      );
    }
    const r = await this.run(job, {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: input.prompt },
            ...(input.images ?? []).map((url) => ({ type: "image" as const, url })),
          ],
        },
      ],
      wantImages: true,
      ...(input.signal ? { signal: input.signal } : {}),
    });
    const url = r.images?.[0];
    const d = url ? decodeDataUrl(url) : null;
    if (!url || !d || !d.bytes.length) throw new Error(`${r.provider} sent no picture`);
    return {
      dataUrl: url,
      mime: d.mime,
      bytes: d.bytes,
      text: r.text,
      provider: r.provider,
      model: r.model,
      ms: r.ms,
      ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}),
    };
  }

  /** run() and parse the answer as JSON (a fenced or surrounded object is accepted). */
  async json<T = unknown>(job: string, req: Request): Promise<{ value: T; result: Result }> {
    const result = await this.run(job, { ...req, json: true });
    return { value: parseJsonLoose(result.text) as T, result };
  }
}

/** The first JSON object in a text, fenced or not. */
export function parseJsonLoose(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {}
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence?.[1]) return JSON.parse(fence[1]);
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("the answer has no JSON object");
}
