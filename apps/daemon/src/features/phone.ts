/**
 * The phone bridge (ekatva app:sarathi): the phone app calls the daemon's
 * own HTTP API through ekatva (the same API as the dashboard, /api/* only),
 * uploads its screen time, Health Connect data, nāda's plays and files, and
 * gets "today" back whenever karma, money or the review change, wherever
 * they changed (phone, dashboard, an agent, the planner).
 *
 * Writes made on the phone carry a clientId: the first answer is stored in
 * client_ids and a resend (its outbox replaying) gets the same answer.
 * Without ekatva the daemon runs as before: the link retries by itself.
 * SARATHI_PHONE=off keeps a throwaway daemon off ekatva.
 */
import { copyFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { type AppFile, connectApp, type EkatvaApp } from "@ekatva/app";
import type { Store } from "../store.js";
import { setPhoneCaller } from "./books.js";
import {
  ApiInput,
  allowPath,
  changesToday,
  HealthUpload,
  PlaysUpload,
  UploadInput,
  UsageUpload,
  uploadDir,
} from "./phone/bridge.js";
import { once, saveHealth, savePlays, saveUsage } from "./phone/db.js";
import type { Ctx, Feature } from "./types.js";
import { dataDir } from "./types.js";
import { saveDataUrl } from "./util.js";

export const MANIFEST = {
  id: "sarathi",
  name: "Sārathi",
  version: "1",
  rate: 300,
  methods: [
    {
      name: "api",
      why: "Use Sārathi from the phone: today, karma, the review, money, Saṃvāda",
      risk: "medium" as const,
      log: false,
    },
    { name: "upload", why: "Save photos and voice clips from the phone", risk: "low" as const },
    { name: "usage.upload", why: "The phone's screen time per app", log: false },
    {
      name: "health.upload",
      why: "Steps, sleep, heart rate and weight (Health Connect)",
      log: false,
    },
    { name: "plays.upload", why: "What nāda played on the phone", log: false },
  ],
  events: [],
};

/** The phone's answer to an `api` call: the HTTP status and the JSON body. */
export interface ApiAnswer {
  status: number;
  body: unknown;
}

/** One `api` call, through the daemon's own HTTP API in-process. */
export async function callApi(ctx: Ctx, raw: unknown): Promise<ApiAnswer> {
  const a = ApiInput.parse(raw);
  if (!allowPath(a.path)) throw new Error(`the phone can't reach ${a.path.slice(0, 80)}`);
  if (!ctx.fetch) throw new Error("the API isn't up yet");
  const fetch = ctx.fetch;
  const write = a.method !== "GET";
  const run = async (): Promise<ApiAnswer> => {
    const res = await fetch(
      new Request(`http://127.0.0.1${a.path}`, {
        method: a.method,
        headers: {
          host: "127.0.0.1",
          "content-type": "application/json",
          "x-sarathi-agent": "phone",
        },
        ...(write ? { body: JSON.stringify(a.body ?? {}) } : {}),
      }),
    );
    const text = await res.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {}
    return { status: res.status, body };
  };
  // 5xx is kept out of client_ids: the outbox may try again later.
  return write ? once(ctx.store, a.clientId, run, (r) => r.status < 500) : run();
}

/** Files from the phone (inline data URLs or ekatva's copies), kept under phone/. */
export function saveUpload(raw: unknown, files: AppFile[]): { paths: string[] } {
  const u = UploadInput.parse(raw ?? {});
  const sub = uploadDir(u.kind);
  const paths = u.files.map((f) => saveDataUrl(sub, f.data));
  for (const f of files) {
    if (!f.path) continue;
    const ext =
      extname(f.name)
        .slice(0, 8)
        .replace(/[^.\w]/g, "") || ".bin";
    const to = join(dataDir(sub), `${Date.now()}-${basename(f.path).slice(0, 12)}${ext}`);
    copyFileSync(f.path, to);
    paths.push(to);
  }
  if (!paths.length) throw new Error("no files came with the upload");
  return { paths };
}

/** The Store calls that change what the phone shows on Today and its widgets. */
const CHANGES = [
  "addKarma",
  "setDay",
  "complete",
  "skip",
  "reopen",
  "move",
  "addExpense",
  "confirmExpense",
  "deleteExpense",
  "confirmNoSpend",
  "review",
  "setBudget",
  "commitPlan",
] as const;

/**
 * Calls `changed` after each of the store's writes above, wherever they
 * come from (the phone, the dashboard, an agent over MCP, the planner).
 * Returns a function that undoes it.
 */
export function watchStore(store: Store, changed: () => void): () => void {
  const s = store as unknown as Record<string, unknown>;
  const undo: (() => void)[] = [];
  for (const name of CHANGES) {
    const orig = s[name];
    if (typeof orig !== "function") continue;
    s[name] = async function (this: unknown, ...args: unknown[]) {
      const r = await (orig as (...a: unknown[]) => Promise<unknown>).apply(store, args);
      changed();
      return r;
    };
    undo.push(() => {
      s[name] = orig;
    });
  }
  return () => {
    for (const u of undo) u();
  };
}

/** How long a "today" waits for a phone that's away (seconds). */
const KEEP_TODAY = 6 * 3600;

export const phone: Feature = {
  name: "phone",
  async start(ctx) {
    if (process.env.SARATHI_PHONE === "off") return;
    let said = false;
    const app: EkatvaApp = connectApp(MANIFEST, {
      onError: (e) => {
        if (said) return;
        said = true;
        ctx.log(`phone: ekatva isn't reachable (${e.message}); retrying quietly`);
      },
      onReady: () => {
        said = false;
        sendToday();
      },
      onStatus: (s, why) => {
        if (s === "waiting") ctx.log("phone: allow Sārathi in Darpaṇa (Apps) to link the phone");
        else if (s === "refused") ctx.log(`phone: ekatva refused the link${why ? `: ${why}` : ""}`);
        else if (s === "linked") ctx.log("phone: linked through ekatva");
      },
    });

    // other features reach the phone's apps (books: phone:vagdevi) through this link
    setPhoneCaller((c) => app.call(c));

    ctx.toPhone = (name, data, keep) => {
      app.emit({ name, data, keep: keep ?? 0 }).catch(() => {});
    };

    // "today" after anything changes, at most every 400 ms.
    let timer: ReturnType<typeof setTimeout> | null = null;
    function sendToday() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void ctx.store
          .todayView()
          .then((today) => ctx.toPhone("today", { today, at: Date.now() }, KEEP_TODAY))
          .catch((e) => ctx.log(`phone: today didn't go out: ${String(e)}`));
      }, 400);
    }
    const unwatch = watchStore(ctx.store, sendToday);

    const guard =
      <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
      async (...a: A): Promise<R> => {
        try {
          return await fn(...a);
        } catch (e) {
          // in words for the phone; zod's issues are long
          const msg =
            e instanceof Error && e.name === "ZodError"
              ? `bad input: ${e.message.slice(0, 300)}`
              : e instanceof Error
                ? e.message
                : String(e);
          throw new Error(msg);
        }
      };

    app.on(
      "api",
      guard(async (input: unknown) => {
        const r = await callApi(ctx, input);
        const a = input as { method?: string; path?: string };
        if (r.status < 400 && changesToday(a.method ?? "GET", String(a.path ?? ""))) sendToday();
        return r;
      }),
    );
    app.on(
      "upload",
      guard(async (input: unknown, _from, files: AppFile[]) => {
        const id = (input as { clientId?: string } | null)?.clientId;
        return once(ctx.store, id, async () => saveUpload(input, files));
      }),
    );
    app.on(
      "usage.upload",
      guard(async (input: unknown) => {
        const u = UsageUpload.parse(input);
        return once(ctx.store, u.clientId, () => saveUsage(ctx.store, u));
      }),
    );
    app.on(
      "health.upload",
      guard(async (input: unknown) => {
        const h = HealthUpload.parse(input);
        return once(ctx.store, h.clientId, () => saveHealth(ctx.store, h));
      }),
    );
    app.on(
      "plays.upload",
      guard(async (input: unknown) => {
        const p = PlaysUpload.parse(input);
        return once(ctx.store, p.clientId, () => savePlays(ctx.store, p));
      }),
    );

    return () => {
      if (timer) clearTimeout(timer);
      unwatch();
      ctx.toPhone = () => {};
      setPhoneCaller(null);
      app.close();
    };
  },
};
