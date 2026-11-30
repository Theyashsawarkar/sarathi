import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Call, Models, type ModelsConfig, parseJsonLoose, promptOf } from "../src/index.js";

const cfg = (
  jobs: ModelsConfig["jobs"],
  providers: ModelsConfig["providers"] = {},
): ModelsConfig => ({
  providers,
  jobs,
  dailyUsdCap: 1,
});

describe("Models", () => {
  it("falls back to the next target when one fails, and logs both", async () => {
    const calls: Call[] = [];
    const m = new Models({
      config: cfg({ chat: ["bad:x", "good:y"] }),
      onCall: (c) => {
        calls.push(c);
      },
      custom: {
        bad: async () => {
          throw new Error("boom");
        },
        good: async (model) => ({ text: "hi", provider: "good", model, ms: 1 }),
      },
    });
    const r = await m.run("chat", { messages: [{ role: "user", content: "x" }] });
    expect(r.text).toBe("hi");
    expect(calls.map((c) => [c.provider, c.ok])).toEqual([
      ["bad", false],
      ["good", true],
    ]);
  });

  it("skips providers that can't run and says why when none can", async () => {
    const m = new Models({
      config: cfg(
        { chat: ["nope", "cli1"] },
        { cli1: { kind: "cli", command: "not-here", args: [], timeoutMs: 1000 } },
      ),
      which: () => false,
    });
    await expect(m.run("chat", { messages: [] })).rejects.toThrow(
      /no provider called nope[\s\S]*not-here isn't installed/,
    );
  });

  it("speaks the OpenAI-compatible API and reads usage and cost", async () => {
    let seen: { url: string; body: Record<string, unknown> } | null = null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen = { url, body: JSON.parse(String(init.body)) };
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "namaste" } }],
          usage: { prompt_tokens: 5, completion_tokens: 2, cost: 0.0001 },
        }),
      );
    }) as unknown as typeof fetch;
    const m = new Models({
      config: cfg(
        { chat: ["local:tiny"] },
        { local: { kind: "openai", baseUrl: "http://127.0.0.1:1/v1/" } },
      ),
      fetch: fakeFetch,
    });
    const r = await m.run("chat", { messages: [{ role: "user", content: "hello" }], json: true });
    expect(r).toMatchObject({
      text: "namaste",
      model: "tiny",
      inputTokens: 5,
      outputTokens: 2,
      costUsd: 0.0001,
    });
    expect(seen!.url).toBe("http://127.0.0.1:1/v1/chat/completions");
    expect(seen!.body.response_format).toEqual({ type: "json_object" });
  });

  it("stops paid calls past the daily cap", async () => {
    const m = new Models({
      config: cfg(
        { chat: ["paid:x"] },
        { paid: { kind: "openai", baseUrl: "http://x/v1", keyFile: "/etc/hostname" } },
      ),
      spentTodayUsd: async () => 5,
    });
    await expect(m.run("chat", { messages: [] })).rejects.toThrow(/cap/);
  });
});

describe("helpers", () => {
  it("parses JSON in a fence or in prose", () => {
    expect(parseJsonLoose('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonLoose('Here: {"a":2} done')).toEqual({ a: 2 });
  });
  it("flattens messages for a CLI agent", () => {
    const p = promptOf(
      [
        { role: "system", content: "be kind" },
        { role: "user", content: "hi" },
      ],
      true,
    );
    expect(p).toContain("### INSTRUCTIONS\nbe kind");
    expect(p).toContain("one JSON object");
  });
});

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

describe("images", () => {
  it("makes a picture through a custom provider and logs the call", async () => {
    const calls: Call[] = [];
    let seen: import("../src/index.js").Request | null = null;
    const m = new Models({
      config: cfg({ image: ["fake:pic-1"] }),
      onCall: (c) => {
        calls.push(c);
      },
      custom: {
        fake: async (model, req) => {
          seen = req;
          return { text: "", images: [PNG], provider: "fake", model, ms: 3, costUsd: 0.04 };
        },
      },
    });
    const r = await m.image("image", { prompt: "the same person, 8 weeks on", images: [PNG] });
    expect(r).toMatchObject({ mime: "image/png", provider: "fake", model: "pic-1", costUsd: 0.04 });
    expect(r.bytes.length).toBeGreaterThan(10);
    expect(seen!.wantImages).toBe(true);
    const parts = seen!.messages[0]!.content as { type: string }[];
    expect(parts.map((p) => p.type)).toEqual(["text", "image"]);
    expect(calls).toMatchObject([{ job: "image", ok: true, costUsd: 0.04 }]);
  });

  it("says plainly when no image model is set up", async () => {
    const m = new Models({
      config: cfg(
        { image: ["or:google/gemini-2.5-flash-image"] },
        { or: { kind: "openai", baseUrl: "http://x/v1", keyFile: "/nowhere/openrouter.key" } },
      ),
    });
    await expect(m.image("image", { prompt: "x" })).rejects.toThrow(
      "no image model is set up: add a key (Gemini or OpenRouter) at /nowhere/openrouter.key",
    );
  });

  it("asks an OpenAI-compatible API for images and reads them back", async () => {
    let body: Record<string, unknown> = {};
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "here", images: [{ image_url: { url: PNG } }] } }],
          usage: { cost: 0.039 },
        }),
      );
    }) as unknown as typeof fetch;
    const m = new Models({
      config: cfg({ image: ["local:img"] }, { local: { kind: "openai", baseUrl: "http://h/v1" } }),
      fetch: fakeFetch,
    });
    const r = await m.image("image", { prompt: "try on", images: [PNG] });
    expect(body.modalities).toEqual(["image", "text"]);
    expect(r).toMatchObject({ text: "here", costUsd: 0.039, mime: "image/png" });
  });

  it("an API that sends no picture is an error, so the next target is tried", async () => {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: "I can't" } }] }),
      )) as unknown as typeof fetch;
    const m = new Models({
      config: cfg({ image: ["local:img"] }, { local: { kind: "openai", baseUrl: "http://h/v1" } }),
      fetch: fakeFetch,
    });
    await expect(m.image("image", { prompt: "x" })).rejects.toThrow(/sent no picture: I can't/);
  });

  it("a CLI sees images as files only when it has imageArgs", async () => {
    const m = new Models({
      config: cfg(
        { vision: ["cli1"] },
        { cli1: { kind: "cli", command: "/bin/cat", args: [], timeoutMs: 5000 } },
      ),
    });
    await expect(
      m.run("vision", {
        messages: [{ role: "user", content: [{ type: "image", url: PNG }] }],
      }),
    ).rejects.toThrow(/can't see images/);
  });

  it("writes images to a temp folder for a CLI and names them in the prompt", async () => {
    // /bin/sh -c 'cat; ls "$0"' prints the prompt, then the folder ({dir} is $0)
    const m = new Models({
      config: cfg(
        { vision: ["sh"] },
        {
          sh: {
            kind: "cli",
            command: "/bin/sh",
            args: ["-c", 'cat; echo; ls "$0"'],
            imageArgs: ["{dir}"],
            timeoutMs: 5000,
          },
        },
      ),
    });
    const r = await m.run("vision", {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "what is this?" },
            { type: "image", url: PNG },
          ],
        },
      ],
    });
    expect(r.text).toMatch(/\[image file: \/.*sarathi-img-.*\/image-1\.png/);
    expect(r.text).toMatch(/image-1\.png$/);
    const dir = /\[image file: (.*)\/image-1\.png/.exec(r.text)![1]!;
    const { existsSync } = await import("node:fs");
    expect(existsSync(dir)).toBe(false); // removed after the call
  });

  it("swaps a flag for its image version and repeats {file} per image", async () => {
    const { cliArgsWithImages } = await import("../src/index.js");
    expect(
      cliArgsWithImages(
        ["-p", "--tools", "", "--no-session-persistence"],
        ["--tools", "Read", "--add-dir", "{dir}"],
        "/t",
        ["/t/a.png"],
      ),
    ).toEqual(["-p", "--no-session-persistence", "--tools", "Read", "--add-dir", "/t"]);
    expect(cliArgsWithImages(["exec", "-"], ["--image", "{file}"], "/t", ["/t/a", "/t/b"])).toEqual(
      ["exec", "--image", "/t/a", "--image", "/t/b", "-"],
    );
  });
});

describe("gemini", () => {
  const keyDir = mkdtempSync(join(tmpdir(), "sarathi-models-"));
  const keyFile = join(keyDir, "gemini.key");
  writeFileSync(keyFile, "test-key\n");
  const geminiCfg = (jobs: Record<string, string[]>) =>
    cfg(jobs, {
      g: {
        kind: "gemini",
        baseUrl: "http://127.0.0.1:1/v1beta",
        keyFile,
        prices: { "flash-test": { in: 1, out: 2 } },
      },
    });

  it("sends system, turns, images and JSON the Gemini way and reads text and usage", async () => {
    let seen: { url: string; headers: Record<string, string>; body: Record<string, any> } | null =
      null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen = {
        url,
        headers: init.headers as Record<string, string>,
        body: JSON.parse(String(init.body)),
      };
      return new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: "hidden", thought: true }, { text: '{"a":1}' }] } },
          ],
          usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 500 },
        }),
      );
    }) as unknown as typeof fetch;
    const m = new Models({ config: geminiCfg({ chat: ["g:flash-test"] }), fetch: fakeFetch });
    const r = await m.run("chat", {
      messages: [
        { role: "system", content: "be brief" },
        { role: "assistant", content: "earlier" },
        {
          role: "user",
          content: [
            { type: "text", text: "what is this" },
            { type: "image", url: "data:image/png;base64,AAAA" },
          ],
        },
      ],
      json: true,
    });
    expect(r).toMatchObject({
      text: '{"a":1}',
      provider: "g",
      model: "flash-test",
      inputTokens: 1000,
    });
    expect(r.costUsd).toBeCloseTo(0.002);
    expect(seen!.url).toBe("http://127.0.0.1:1/v1beta/models/flash-test:generateContent");
    expect(seen!.headers["x-goog-api-key"]).toBe("test-key");
    expect(seen!.body.systemInstruction).toEqual({ parts: [{ text: "be brief" }] });
    expect(seen!.body.contents.map((c: { role: string }) => c.role)).toEqual(["model", "user"]);
    expect(seen!.body.contents[1].parts[1]).toEqual({
      inlineData: { mimeType: "image/png", data: "AAAA" },
    });
    expect(seen!.body.generationConfig.responseMimeType).toBe("application/json");
  });

  it("asks for pictures and returns them as data URLs", async () => {
    let body: Record<string, any> = {};
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ inlineData: { mimeType: "image/png", data: "QUJD" } }] } },
          ],
        }),
      );
    }) as unknown as typeof fetch;
    const m = new Models({ config: geminiCfg({ image: ["g:img"] }), fetch: fakeFetch });
    const r = await m.run("image", {
      messages: [{ role: "user", content: "a wheel" }],
      wantImages: true,
    });
    expect(body.generationConfig.responseModalities).toEqual(["IMAGE", "TEXT"]);
    expect(r.images).toEqual(["data:image/png;base64,QUJD"]);
  });

  it("a blocked or empty answer is an error, so the next target is tried", async () => {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }),
      )) as unknown as typeof fetch;
    const m = new Models({
      config: geminiCfg({ chat: ["g:flash-test"] }),
      fetch: fakeFetch,
      custom: { fake: async (model) => ({ text: "ok", provider: "fake", model, ms: 1 }) },
    });
    (m.config.jobs.chat as string[]).push("fake:x");
    const r = await m.run("chat", { messages: [{ role: "user", content: "hi" }] });
    expect(r.provider).toBe("fake");
  });
});
