/**
 * The always-on service: the HTTP API and dashboard on 127.0.0.1:4317, the
 * MCP socket for agents (pranali), and the day's rhythm.
 */
import { chmodSync, existsSync, rmSync } from "node:fs";
import { createServer as createNetServer, type Server as NetServer, type Socket } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connect, databaseUrl } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models } from "@sarathi/models";
import { Sakshi } from "@sarathi/sources";
import { setExtraActions, setExtraContext } from "./brain.js";
import { FEATURES, featureContext } from "./features/index.js";
import type { Ctx } from "./features/types.js";
import { api } from "./http.js";
import { mcpServer } from "./mcp.js";
import {
  activatedFd,
  forgetActivation,
  HELLO_MAX,
  HELLO_OK,
  HELLO_TIMEOUT_MS,
  helloRefused,
  parseHello,
  prepareSocketDir,
  socketIsDead,
} from "./mcpSocket.js";
import { notify, Scheduler } from "./scheduler.js";
import { Store } from "./store.js";

export const PORT = Number(process.env.SARATHI_PORT ?? 4317);

export function mcpSocketPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.PRANALI_SOCKET) return env.PRANALI_SOCKET;
  if (env.XDG_RUNTIME_DIR) return join(env.XDG_RUNTIME_DIR, "sarathi", "mcp.sock");
  return join(env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "sarathi", "run", "mcp.sock");
}

/** Opens the database and the model layer the way the daemon and the CLI both use them. */
export function open() {
  const { db, close } = connect(databaseUrl());
  const store = new Store(db);
  const models = new Models({
    onCall: (c) => store.logCall(c).catch(() => {}),
    spentTodayUsd: () => store.spentTodayUsd(),
  });
  return { store, models, close };
}

const log = (m: string) => console.log(`[sarathi] ${m}`);

export async function runDaemon(): Promise<void> {
  await runMigrations();
  const { store, models, close } = open();
  await store.user();
  const webDir = join(dirname(fileURLToPath(import.meta.url)), "../../web/dist");

  // Sākṣī: the watchers (music, agent chats, screen time). SARATHI_WATCH=off turns them off,
  // or a list ("music,agent") picks some.
  const watch = (process.env.SARATHI_WATCH ?? "").trim();
  const sakshi =
    watch === "off" || watch === "0"
      ? null
      : new Sakshi(
          (list) => store.addEvents(list),
          (m) => log(`sākṣī ${m}`),
          watch ? { only: watch.split(",").map((w) => w.trim()) } : {},
        );
  // the first run imports agent history: don't hold the API back for it
  void sakshi?.start().catch((e) => log(`sākṣī didn't start: ${String(e)}`));

  // Features share one context; the phone bridge sets toPhone once it's linked.
  const ctx: Ctx = { store, models, log, notify, toPhone: () => {} };
  const app = api(store, models, webDir, () => sakshi?.status() ?? [], ctx);
  ctx.fetch = async (req) => app.fetch(req);
  setExtraContext((day) => featureContext(ctx, day));
  setExtraActions(
    FEATURES.flatMap((f) =>
      (f.actions ?? []).map((a) => ({
        type: a.type,
        example: a.example,
        when: a.when,
        parse: (raw: unknown) => {
          const r = a.schema.safeParse(raw);
          return r.success ? { ok: true as const, value: r.data } : { ok: false as const };
        },
        run: (args: unknown) => a.run(ctx, args),
      })),
    ),
  );
  const stops: Array<() => Promise<void> | void> = [];
  for (const f of FEATURES) {
    try {
      const stopIt = await f.start?.(ctx);
      if (stopIt) stops.push(stopIt);
    } catch (e) {
      log(`${f.name} didn't start: ${String(e)}`);
    }
  }

  const http = serve({
    fetch: app.fetch,
    // the server mode listens where the HTTPS proxy reaches it; the laptop only on loopback
    hostname:
      process.env.SARATHI_SERVER === "1" ? (process.env.SARATHI_HOST ?? "127.0.0.1") : "127.0.0.1",
    port: PORT,
  });
  log(`dashboard and API on http://127.0.0.1:${PORT}`);

  const scheduler = new Scheduler(store, models, log, ctx);
  await scheduler.start();

  // MCP for agents, through pranali.
  const sessions = new Set<Socket>();
  const mcp = createNetServer({ allowHalfOpen: true }, (socket) => {
    sessions.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sessions.delete(socket));
    const timer = setTimeout(() => socket.destroy(), HELLO_TIMEOUT_MS);
    let head = Buffer.alloc(0);
    const hello = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const nl = head.indexOf(10);
      if (nl < 0) {
        if (head.length > HELLO_MAX) socket.destroy();
        return;
      }
      clearTimeout(timer);
      socket.off("data", hello);
      socket.pause();
      const said = parseHello(head.subarray(0, nl).toString("utf8"));
      if ("error" in said) {
        if (said.pranali) socket.end(helloRefused(said.error));
        else socket.destroy();
        return;
      }
      const rest = head.subarray(nl + 1);
      if (rest.length) socket.unshift(rest);
      if (said.pranali) socket.write(HELLO_OK);
      const server = mcpServer(store, models, said.agent, {
        onSettings: () => void scheduler.start(),
        ctx,
      });
      const transport = new StdioServerTransport(socket, socket);
      socket.on("close", () => void server.close().catch(() => {}));
      server.connect(transport).then(
        () => socket.resume(),
        () => socket.destroy(),
      );
    };
    socket.on("data", hello);
  });
  let bound: string | null = null;
  const fd = activatedFd(process.env, process.pid);
  forgetActivation(process.env);
  await new Promise<void>((resolve) => {
    if (fd !== null) {
      mcp.listen({ fd }, () => resolve());
      return;
    }
    const path = mcpSocketPath();
    const wrong = prepareSocketDir(path);
    if (wrong) {
      log(`no MCP socket: ${wrong}`);
      return resolve();
    }
    void (async () => {
      if (existsSync(path)) {
        if (!(await socketIsDead(path))) {
          log(`no MCP socket: ${path} is in use`);
          return resolve();
        }
        rmSync(path, { force: true });
      }
      const old = process.umask(0o177);
      mcp.listen(path, () => {
        process.umask(old);
        chmodSync(path, 0o600);
        bound = path;
        resolve();
      });
    })();
  });
  log(`MCP for agents: ${fd !== null ? "socket from systemd" : (bound ?? "off")}`);

  const stop = async () => {
    log("stopping");
    scheduler.stop();
    for (const s of stops) await Promise.resolve(s()).catch(() => {});
    await sakshi?.stop().catch(() => {});
    await closeNet(mcp, sessions);
    if (bound) rmSync(bound, { force: true });
    http.close();
    await close();
    process.exit(0);
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

function closeNet(server: NetServer, sessions: Set<Socket>): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    const t = setTimeout(() => {
      for (const s of sessions) s.destroy();
    }, 20_000);
    t.unref();
    if (!sessions.size) clearTimeout(t);
  });
}

/** `sarathi mcp`: the same tools over this process's stdio (for agents without pranali). */
export async function runStdioMcp(agent: string): Promise<void> {
  const { store, models } = open();
  const server = mcpServer(store, models, agent);
  await server.connect(new StdioServerTransport());
}
