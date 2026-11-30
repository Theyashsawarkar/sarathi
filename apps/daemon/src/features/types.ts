/**
 * A feature (voice, style, gym, calendar…) plugs into the daemon here: its
 * own HTTP routes, MCP tools, scheduled jobs and phone methods, all in its
 * own file, so features never edit each other's code. Register it in
 * `features/index.ts`.
 */
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Models } from "@sarathi/models";
import type { Hono } from "hono";
import type { Store } from "../store.js";

export interface Ctx {
  store: Store;
  models: Models;
  log: (m: string) => void;
  /** a desktop notification (never throws) */
  notify: (title: string, body: string) => void;
  /** to the phone, held until it's reachable (no-op without ekatva) */
  toPhone: (name: string, data: unknown, keepSeconds?: number) => void;
  /** who is calling: "web", "phone", "cli", or an agent's name */
  agent?: string;
  /** the daemon's own HTTP API in-process (the phone bridge answers through it) */
  fetch?: (req: Request) => Promise<Response>;
}

/** A job at a time of day ("HH:MM", user's timezone) or a cron pattern; weekly "Sun 10:00". */
export interface Job {
  name: string;
  /** a croner pattern ("0 10 * * 0"), or a settings key holding "HH:MM" with `fallback` */
  cron?: string;
  setting?: string;
  fallback?: string;
  run: (ctx: Ctx) => Promise<void>;
}

/** Something Saṃvāda can do when the user says it ("ate dal rice", "wore the navy shirt"). */
export interface ChatAction {
  type: string;
  /** one JSON example line for the prompt, e.g. {"type":"log_meal","text":"dal rice","slot":"lunch"} */
  example: string;
  /** when to use it, a few words */
  when: string;
  schema: import("zod").ZodType;
  run: (ctx: Ctx, args: unknown) => Promise<unknown>;
}

export interface Feature {
  name: string;
  routes?: (app: Hono, ctx: Ctx) => void;
  tools?: (server: McpServer, ctx: Ctx) => void;
  jobs?: Job[];
  /** runs once when the daemon starts (watchers, seeds); a returned function stops it */
  start?: (ctx: Ctx) => Promise<(() => Promise<void> | void) | void>;
  actions?: ChatAction[];
  /**
   * `sarathi <command>`s. `withCtx` opens the database for the action and
   * closes it after (errors are printed, exit code 1).
   */
  cli?: (
    program: import("commander").Command,
    withCtx: <A extends unknown[]>(
      fn: (ctx: Ctx, ...a: A) => Promise<void>,
    ) => (...a: A) => Promise<void>,
  ) => void;
  /** what the morning plan and Saṃvāda should know from this feature, in a few lines */
  context?: (ctx: Ctx, day: string) => Promise<string | null>;
}

/** ~/.local/share/sarathi/<sub> (made on first use): photos, audio, images, voices. */
export function dataDir(sub: string): string {
  const d = join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), "sarathi", sub);
  mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}

export const silentCtx = (store: Store, models: Models): Ctx => ({
  store,
  models,
  log: () => {},
  notify: () => {},
  toPhone: () => {},
});
