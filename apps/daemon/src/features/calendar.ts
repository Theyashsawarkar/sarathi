/**
 * Google Calendar both ways: read the user's events (the planner builds the
 * day around them), write karma to a separate "Sārathi" calendar, and let
 * changes flow back (a moved or deleted Sārathi event moves or skips its
 * karma; a clashing new meeting re-plans the rest of today).
 *
 * When it syncs: when the daemon starts, before the nightly plan, in the
 * morning refresh (`refreshAt`, 05:00) and on demand (CLI, API, MCP). No
 * polling.
 *
 * Push, later: Google's `events.watch` sends a POST to a public HTTPS
 * address whenever a calendar changes. ekatva's tunnel can carry it: the
 * tunnel exposes https://<tunnel>/sarathi/calendar, ekatva's daemon checks
 * the channel token (`X-Goog-Channel-Token`) and relays it here as JSON to
 * `POST /api/calendar/push {"channelToken": "…"}`, which runs the same
 * incremental sync. Watch channels last at most a week, so the morning job
 * would renew them. Until then the syncs above keep it current.
 */
import { addDays, eventLine } from "@sarathi/core";
import { z } from "zod";
import { onPlanned } from "../brain.js";
import { dayIn } from "../store.js";
import { forgetToken, signIn } from "./calendar/google.js";
import {
  afterSignIn,
  calSettings,
  createEvent,
  disconnect,
  eventsBetween,
  pushDay,
  setCal,
  status,
  sync,
} from "./calendar/sync.js";
import { type Ctx, type Feature, silentCtx } from "./types.js";
import { wrap } from "./util.js";

const DayStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Write = z.enum(["all", "timed", "main", "off"]);

export const EventInput = z.object({
  title: z.string().min(1).max(300),
  day: DayStr,
  at: HHMM.optional(),
  minutes: z
    .number()
    .int()
    .min(5)
    .max(24 * 60)
    .optional(),
  description: z.string().max(4000).optional(),
  location: z.string().max(300).optional(),
  attendees: z.array(z.string().email()).max(50).optional(),
  calendarId: z.string().optional(),
});

const SettingsInput = z.object({
  write: Write.optional(),
  read: z.array(z.string().min(1)).min(1).optional(),
});

// A planned day goes to the Sārathi calendar (today and later only).
onPlanned("calendar", async (store, models, day) => {
  const ctx = silentCtx(store, models);
  if (day < (await store.today())) return;
  await pushDay(ctx, day);
});

/** Today's and tomorrow's events for the planner and Saṃvāda. */
async function contextLines(ctx: Ctx, day: string): Promise<string | null> {
  const st = await status(ctx);
  if (!st.connected) return null;
  const u = await ctx.store.user();
  const list = await eventsBetween(ctx, day, addDays(day, 1));
  const lines = [day, addDays(day, 1)].map((d) => {
    const evs = list.filter((e) => e.day === d);
    return `${d}: ${evs.length ? evs.map((e) => eventLine(e, u.timezone)).join("; ") : "nothing in the calendar"}`;
  });
  return `${lines.join("\n")}\n(karma go to the Sārathi calendar: ${st.write}; plan around busy times)`;
}

async function connectNow(ctx: Ctx, open = true) {
  const { url, done } = await signIn({ open });
  const finished = done.then(async () => {
    const r = await afterSignIn(ctx);
    const today = await ctx.store.today();
    await pushDay(ctx, today).catch((e) => ctx.log(`calendar: writing today failed: ${String(e)}`));
    await pushDay(ctx, addDays(today, 1)).catch(() => {});
    ctx.notify(
      "Google Calendar connected",
      "Sārathi can read your days and write karma to its own calendar.",
    );
    return r;
  });
  return { url, finished };
}

export const calendar: Feature = {
  name: "calendar",

  start: async (ctx) => {
    // first sync as the daemon wakes; never holds the start back
    void sync(ctx).then(
      (r) =>
        !r.skipped &&
        ctx.log(`calendar: synced ${r.calendars} calendar(s), ${r.changed} change(s)`),
      (e) => ctx.log(`calendar sync failed: ${String(e)}`),
    );
  },

  jobs: [
    {
      // the morning refresh: runs before the other 05:00 jobs (weather, outfit)
      name: "refresh",
      setting: "refreshAt",
      fallback: "05:00",
      run: async (ctx) => {
        const r = await sync(ctx);
        if (!r.skipped) {
          ctx.log(
            `calendar refresh: ${r.changed} change(s)${r.replanned ? `; ${r.replanned}` : ""}`,
          );
          await pushDay(ctx, await ctx.store.today());
        }
      },
    },
  ],

  context: (ctx, day) => contextLines(ctx, day),

  actions: [
    {
      type: "calendar_event",
      example:
        '{"type":"calendar_event","title":"Call with Rohan","day":"YYYY-MM-DD","at":"18:00","minutes":30}',
      when: "they ask to put something in their Google Calendar (a call, a meeting, a reminder)",
      schema: EventInput.extend({ type: z.literal("calendar_event") }),
      run: async (ctx, a) => {
        const { type: _t, ...e } = a as z.infer<typeof EventInput> & { type: string };
        return createEvent(ctx, e);
      },
    },
  ],

  routes: (app, ctx) => {
    app.get("/api/calendar", async (c) => {
      const today = await ctx.store.today();
      const days = Math.min(31, Number(c.req.query("days") ?? 7));
      return c.json({
        ...(await status(ctx)),
        today,
        events: await eventsBetween(ctx, today, addDays(today, days - 1), { all: true }),
      });
    });
    app.post("/api/calendar/sync", async (c) => c.json(await sync(ctx)));
    app.post("/api/calendar/connect", async (c) => {
      const { url, finished } = await connectNow(ctx, true);
      finished.catch((e) => ctx.log(`calendar connect failed: ${String(e)}`));
      return c.json({ url, note: "Finish the sign-in in the browser tab that opened." });
    });
    app.post("/api/calendar/disconnect", async (c) => {
      forgetToken();
      await disconnect(ctx);
      return c.json(await status(ctx));
    });
    app.patch("/api/calendar/settings", async (c) => {
      const b = SettingsInput.parse(await c.req.json());
      await setCal(ctx, b);
      if (b.write && b.write !== "off") {
        const today = await ctx.store.today();
        await pushDay(ctx, today).catch(() => {});
        await pushDay(ctx, addDays(today, 1)).catch(() => {});
      }
      return c.json(await status(ctx));
    });
    app.post("/api/calendar/events", async (c) =>
      c.json(await createEvent(ctx, EventInput.parse(await c.req.json())), 201),
    );
    app.post("/api/calendar/push-day", async (c) => {
      const b = z.object({ day: DayStr.optional() }).parse(await c.req.json().catch(() => ({})));
      return c.json(await pushDay(ctx, b.day ?? (await ctx.store.today())));
    });
    // A relayed Google push notification (see the top of this file).
    app.post("/api/calendar/push", async (c) => {
      const b = z
        .object({ channelToken: z.string().optional() })
        .parse(await c.req.json().catch(() => ({})));
      const want = (await calSettings(ctx)).channelToken;
      if (!want || b.channelToken !== want) return c.json({ error: "unknown channel" }, 403);
      void sync(ctx).catch((e) => ctx.log(`calendar push sync failed: ${String(e)}`));
      return c.json({ ok: true });
    });
  },

  tools: (s, ctx) => {
    s.registerTool(
      "sarathi_calendar_status",
      {
        description:
          "Google Calendar: connected or not, which calendars are read, what goes to the Sārathi calendar, the last sync.",
      },
      wrap(async () => status(ctx)),
    );
    s.registerTool(
      "sarathi_calendar_sync",
      {
        description:
          "Sync Google Calendar now (incremental). Moved or deleted Sārathi events move or skip karma; a clashing meeting re-plans the rest of today.",
      },
      wrap(async () => sync(ctx)),
    );
    s.registerTool(
      "sarathi_calendar_events",
      {
        description:
          "The user's calendar events between two days (default: today and the next 6). all=true includes Sārathi's own.",
        inputSchema: {
          from: DayStr.optional(),
          to: DayStr.optional(),
          all: z.boolean().optional(),
        },
      },
      wrap(async (a) => {
        const today = await ctx.store.today();
        return eventsBetween(ctx, a.from ?? today, a.to ?? addDays(a.from ?? today, 6), {
          all: !!a.all,
        });
      }),
    );
    s.registerTool(
      "sarathi_calendar_create_event",
      {
        description:
          'Create an event in the user\'s own Google Calendar ("put a call with Rohan on Friday at 6"). day YYYY-MM-DD, at HH:MM in their timezone (none = all day), minutes default 30.',
        inputSchema: EventInput.shape,
      },
      wrap(async (a) => createEvent(ctx, EventInput.parse(a))),
    );
    s.registerTool(
      "sarathi_calendar_settings",
      {
        description:
          'Which karma go to the Sārathi calendar (write: all, timed, main or off) and which calendars are read (read: ids, default ["primary"]).',
        inputSchema: SettingsInput.shape,
      },
      wrap(async (a) => {
        await setCal(ctx, SettingsInput.parse(a));
        return status(ctx);
      }),
    );
  },

  cli: (program, withCtx) => {
    const cal = program.command("calendar").description("Google Calendar: connect, status, sync");
    cal
      .command("connect")
      .description("Sign in to Google (opens the consent page) and make the Sārathi calendar")
      .option("--no-open", "print the URL instead of opening the browser")
      .action(
        withCtx(async (ctx, o: { open: boolean }) => {
          const { url, finished } = await connectNow(ctx, o.open);
          console.log(o.open ? `Opened the Google sign-in. If no tab opened, go to:\n${url}` : url);
          const r = await finished;
          console.log(`Connected. Synced ${r.calendars} calendar(s), ${r.changed} event(s).`);
        }),
      );
    cal
      .command("status")
      .description("Connected or not, settings, the last sync, the next events")
      .action(
        withCtx(async (ctx) => {
          const st = await status(ctx);
          console.log(
            st.connected
              ? `connected${st.account ? ` as ${st.account}` : ""} · reads ${st.read.join(", ")} · writes ${st.write} karma · last sync ${st.lastSyncAt ?? "never"}`
              : `not connected${st.client ? ` (OAuth client: ${st.client})` : " (no OAuth client found)"}: run \`sarathi calendar connect\``,
          );
          if (st.lastError) console.log(`last error: ${st.lastError}`);
          if (!st.connected) return;
          const u = await ctx.store.user();
          const today = dayIn(u.timezone, ctx.store.now());
          for (const e of await eventsBetween(ctx, today, addDays(today, 2), { all: true }))
            console.log(`  ${e.day} ${eventLine(e, u.timezone)}${e.sarathi ? " (Sārathi)" : ""}`);
        }),
      );
    cal
      .command("sync")
      .description("Sync now")
      .action(withCtx(async (ctx) => console.log(await sync(ctx))));
    cal
      .command("write <mode>")
      .description("Which karma go to the Sārathi calendar: all, timed, main or off")
      .action(
        withCtx(async (ctx, mode: string) => {
          await setCal(ctx, { write: Write.parse(mode) });
          console.log(await pushDay(ctx, await ctx.store.today()));
        }),
      );
    cal
      .command("add <title>")
      .description("Add an event to your own calendar")
      .requiredOption("--day <day>", "YYYY-MM-DD")
      .option("--at <HH:MM>")
      .option("--minutes <n>", "length", "30")
      .action(
        withCtx(async (ctx, title: string, o: { day: string; at?: string; minutes: string }) =>
          console.log(
            await createEvent(
              ctx,
              EventInput.parse({
                title,
                day: o.day,
                ...(o.at ? { at: o.at } : {}),
                minutes: Number(o.minutes),
              }),
            ),
          ),
        ),
      );
    cal
      .command("disconnect")
      .description("Forget the Google token")
      .action(
        withCtx(async (ctx) => {
          forgetToken();
          await disconnect(ctx);
          console.log("Disconnected. The Sārathi calendar stays in Google until you delete it.");
        }),
      );
  },
};
