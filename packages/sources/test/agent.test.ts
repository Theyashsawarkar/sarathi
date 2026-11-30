import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AgentWatcher,
  decodeProjectDir,
  defaultRoots,
  type FileMeta,
  isTranscript,
  MAX_TEXT,
  parseClaudeLine,
  parseCodexLine,
} from "../src/agent.js";
import type { SourceEvent } from "../src/types.js";

const NOW = Date.parse("2026-11-19T10:00:00Z");

const claudeUser = (text: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: "user",
    message: { role: "user", content: text },
    uuid: "u-1",
    timestamp: "2026-11-19T09:00:00.000Z",
    cwd: "/home/someone/code/demo",
    sessionId: "s-1",
    origin: { kind: "human" },
    ...extra,
  });
const claudeAssistant = (content: unknown[], model = "some-model-1") =>
  JSON.stringify({
    type: "assistant",
    message: { model, role: "assistant", content },
    uuid: "a-1",
    timestamp: "2026-11-19T09:00:05.000Z",
    cwd: "/home/someone/code/demo",
    sessionId: "s-1",
  });

describe("parseClaudeLine", () => {
  it("reads a typed prompt", () => {
    expect(parseClaudeLine(claudeUser("fix the login bug"), "-home-someone-code-demo")).toEqual({
      kind: "user",
      at: new Date("2026-11-19T09:00:00.000Z"),
      text: "fix the login bug",
      sessionId: "s-1",
      project: "/home/someone/code/demo",
      cwd: "/home/someone/code/demo",
      model: null,
      uuid: "u-1",
    });
  });
  it("keeps the session's first folder as the project when it moves around", () => {
    const meta = {};
    parseClaudeLine(claudeUser("start"), "p", meta);
    const m = parseClaudeLine(
      claudeUser("later", { cwd: "/home/someone/code/demo/api" }),
      "p",
      meta,
    );
    expect(m).toMatchObject({
      project: "/home/someone/code/demo",
      cwd: "/home/someone/code/demo/api",
    });
  });
  it("reads the assistant's text, skipping thinking and tool calls", () => {
    expect(parseClaudeLine(claudeAssistant([{ type: "thinking", thinking: "…" }]), "p")).toBeNull();
    expect(
      parseClaudeLine(claudeAssistant([{ type: "tool_use", name: "Bash", input: {} }]), "p"),
    ).toBeNull();
    expect(parseClaudeLine(claudeAssistant([{ type: "text", text: "Done." }]), "p")).toMatchObject({
      kind: "assistant",
      text: "Done.",
      model: "some-model-1",
    });
    expect(
      parseClaudeLine(claudeAssistant([{ type: "text", text: "x" }], "<synthetic>"), "p"),
    ).toBeNull();
  });
  it("skips tool results, meta lines, summaries, notifications and interrupts", () => {
    const tr = [{ type: "tool_result", tool_use_id: "t", content: "big output" }];
    expect(parseClaudeLine(claudeUser(tr), "p")).toBeNull();
    expect(parseClaudeLine(claudeUser("x", { isMeta: true }), "p")).toBeNull();
    expect(parseClaudeLine(claudeUser("x", { isSidechain: true }), "p")).toBeNull();
    expect(parseClaudeLine(claudeUser("summary", { isCompactSummary: true }), "p")).toBeNull();
    expect(
      parseClaudeLine(
        claudeUser("<task-notification>…", { origin: { kind: "task-notification" } }),
        "p",
      ),
    ).toBeNull();
    expect(parseClaudeLine(claudeUser("[Request interrupted by user]"), "p")).toBeNull();
    expect(parseClaudeLine('{"type":"api-request-blob","message":{}}', "p")).toBeNull();
    expect(parseClaudeLine("not json", "p")).toBeNull();
  });
  it("joins text parts of a list prompt and truncates long text", () => {
    const m = parseClaudeLine(
      claudeUser([
        { type: "text", text: "look at" },
        { type: "image", source: {} },
        { type: "text", text: "x".repeat(10_000) },
      ]),
      "p",
    );
    expect(m!.text.startsWith("look at\nxxx")).toBe(true);
    expect(m!.text.length).toBe(MAX_TEXT);
  });
  it("falls back to the folder name when there is no cwd", () => {
    const line = JSON.stringify({
      type: "user",
      message: { role: "user", content: "hi" },
      timestamp: "2026-11-19T09:00:00Z",
    });
    expect(parseClaudeLine(line, "-home-someone-demo")!.project).toBe("/home/someone/demo");
    expect(decodeProjectDir("plain")).toBe("plain");
  });
});

describe("parseCodexLine", () => {
  it("carries the session and model to later messages", () => {
    const meta: FileMeta = {};
    const lines = [
      {
        timestamp: "2026-11-19T09:00:00Z",
        type: "session_meta",
        payload: { id: "cx-1", cwd: "/w/demo" },
      },
      {
        timestamp: "2026-11-19T09:00:01Z",
        type: "turn_context",
        payload: { model: "codex-model", cwd: "/w/demo" },
      },
      {
        timestamp: "2026-11-19T09:00:02Z",
        type: "response_item",
        payload: { type: "message", role: "user", content: [] },
      },
      {
        timestamp: "2026-11-19T09:00:02Z",
        type: "event_msg",
        payload: { type: "user_message", message: "add tests" },
      },
      { timestamp: "2026-11-19T09:00:09Z", type: "event_msg", payload: { type: "token_count" } },
      {
        timestamp: "2026-11-19T09:00:10Z",
        type: "event_msg",
        payload: { type: "agent_message", message: "Added." },
      },
    ].map((l) => parseCodexLine(JSON.stringify(l), meta));
    expect(lines.filter(Boolean)).toEqual([
      {
        kind: "user",
        at: new Date("2026-11-19T09:00:02Z"),
        text: "add tests",
        sessionId: "cx-1",
        project: "/w/demo",
        model: "codex-model",
      },
      {
        kind: "assistant",
        at: new Date("2026-11-19T09:00:10Z"),
        text: "Added.",
        sessionId: "cx-1",
        project: "/w/demo",
        model: "codex-model",
      },
    ]);
  });
});

describe("AgentWatcher", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sarathi-agent-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const setup = () => {
    const claude = join(dir, "claude", "projects");
    const proj = join(claude, "-home-someone-code-demo");
    mkdirSync(join(proj, "s-1", "subagents"), { recursive: true });
    const codex = join(dir, "codex", "sessions", "2026", "11", "19");
    mkdirSync(codex, { recursive: true });
    return { claude, proj, codexRoot: join(dir, "codex", "sessions"), codex };
  };
  const watcher = (got: SourceEvent[], roots: { claude: string; codexRoot: string }) =>
    new AgentWatcher({
      sink: async (l) => void got.push(...l),
      roots: [
        { agent: "claude", dir: roots.claude },
        { agent: "codex", dir: roots.codexRoot },
      ],
      statePath: join(dir, "state", "agents.json"),
      clock: () => NOW,
      watch: false,
    });

  it("imports new lines once, keeps offsets across restarts, waits for a partial line", async () => {
    const p = setup();
    const file = join(p.proj, "s-1.jsonl");
    writeFileSync(
      file,
      `${claudeUser("first")}\n${claudeAssistant([{ type: "text", text: "reply" }])}\n`,
    );
    // a subagent's transcript is not the user's conversation
    writeFileSync(join(p.proj, "s-1", "subagents", "agent-x.jsonl"), `${claudeUser("sub")}\n`);
    writeFileSync(
      join(p.codex, "rollout-1.jsonl"),
      `${JSON.stringify({ timestamp: "2026-11-19T09:30:00Z", type: "session_meta", payload: { id: "cx", cwd: "/w" } })}\n` +
        `${JSON.stringify({ timestamp: "2026-11-19T09:31:00Z", type: "event_msg", payload: { type: "user_message", message: "codex prompt" } })}\n`,
    );
    const got: SourceEvent[] = [];
    let w = watcher(got, { claude: p.claude, codexRoot: p.codexRoot });
    await w.start();
    expect(got.map((e) => [e.data.agent, e.kind, e.data.text])).toEqual([
      ["claude", "user", "first"],
      ["claude", "assistant", "reply"],
      ["codex", "user", "codex prompt"],
    ]);
    // half a line arrives: nothing until it is whole
    const next = claudeUser("second");
    appendFileSync(file, next.slice(0, 30));
    await w.scan();
    expect(got).toHaveLength(3);
    await w.stop();
    appendFileSync(file, `${next.slice(30)}\n`);

    // a restart reads only what is new, even for Codex's session id
    const again: SourceEvent[] = [];
    w = watcher(again, { claude: p.claude, codexRoot: p.codexRoot });
    appendFileSync(
      join(p.codex, "rollout-1.jsonl"),
      `${JSON.stringify({ timestamp: "2026-11-19T09:40:00Z", type: "event_msg", payload: { type: "agent_message", message: "ok" } })}\n`,
    );
    await w.start();
    expect(again.map((e) => [e.data.text, e.data.sessionId])).toEqual([
      ["second", "s-1"],
      ["ok", "cx"],
    ]);
    await w.stop();
    expect(JSON.parse(readFileSync(join(dir, "state", "agents.json"), "utf8")).version).toBe(1);
  });

  it("skips history older than the backfill window", async () => {
    const p = setup();
    const old = join(p.proj, "old.jsonl");
    writeFileSync(old, `${claudeUser("ancient")}\n`);
    const t = (NOW - 40 * 86_400_000) / 1000;
    utimesSync(old, t, t);
    const recent = join(p.proj, "recent.jsonl");
    writeFileSync(
      recent,
      `${claudeUser("old line", { timestamp: "2026-09-01T00:00:00Z" })}\n${claudeUser("new line")}\n`,
    );
    const got: SourceEvent[] = [];
    const w = watcher(got, { claude: p.claude, codexRoot: p.codexRoot });
    await w.start();
    await w.stop();
    expect(got.map((e) => e.data.text)).toEqual(["new line"]);
  });

  it("starts over when a file is truncated", async () => {
    const p = setup();
    const file = join(p.proj, "s.jsonl");
    writeFileSync(file, `${claudeUser("one")}\n${claudeUser("two")}\n`);
    const got: SourceEvent[] = [];
    const w = watcher(got, { claude: p.claude, codexRoot: p.codexRoot });
    await w.start();
    writeFileSync(file, `${claudeUser("three")}\n`);
    await w.scan();
    await w.stop();
    expect(got.map((e) => e.data.text)).toEqual(["one", "two", "three"]);
  });

  it("knows which files are transcripts", () => {
    const r = { agent: "claude" as const, dir: "/r" };
    expect(isTranscript(r, "/r/p/s.jsonl")).toBe(true);
    expect(isTranscript(r, "/r/p/s/subagents/a.jsonl")).toBe(false);
    expect(isTranscript(r, "/r/p/memory.md")).toBe(false);
    expect(isTranscript({ agent: "codex", dir: "/c" }, "/c/2026/11/19/x.jsonl")).toBe(true);
  });

  it("finds vesha profiles and drops ones linked to the same history", () => {
    mkdirSync(join(dir, "home", ".claude", "projects"), { recursive: true });
    const home = realpathSync(join(dir, "home"));
    const prof = join(home, ".local", "state", "vesha", "profiles");
    mkdirSync(join(prof, "work", "projects"), { recursive: true });
    mkdirSync(join(prof, "linked"), { recursive: true });
    symlinkSync(join(home, ".claude", "projects"), join(prof, "linked", "projects"));
    const roots = defaultRoots({ HOME: home });
    expect(roots.map((r) => r.dir.replace(home, "~"))).toEqual([
      "~/.claude/projects",
      "~/.local/state/vesha/profiles/work/projects",
    ]);
  });
});
