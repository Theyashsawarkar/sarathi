/**
 * The day's rhythm, at the user's times in their timezone: the morning
 * note, the Sandhyā reminder and the nightly plan for tomorrow. Timers
 * fire only at those moments (no polling).
 *
 * The night: sync the calendar, score today's predictions (rhythm), plan
 * tomorrow, then the after-plan steps (the calendar writes it, rhythm
 * predicts it). Feature jobs that fall on the same minute run one after
 * another, the calendar's first, so the 05:00 morning refresh reads the
 * calendar before the weather and the outfit are made (features: use
 * `setting: "refreshAt", fallback: "05:00"` for a morning-refresh job).
 */
import { spawn } from "node:child_process";
import { addDays } from "@sarathi/core";
import type { Models } from "@sarathi/models";
import { Cron } from "croner";
import { afterPlan, planDay } from "./brain.js";
import { sync as calendarSync } from "./features/calendar/sync.js";
import { FEATURES } from "./features/index.js";
import { nightBeforePlan } from "./features/rhythm.js";
import { type Ctx, silentCtx } from "./features/types.js";
import type { Store } from "./store.js";

export interface Times {
  morningAt: string;
  sandhyaAt: string;
  planAt: string;
}
export const DEFAULT_TIMES: Times = { morningAt: "07:00", sandhyaAt: "21:30", planAt: "23:00" };

const cronAt = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${m ?? 0} ${h ?? 0} * * *`;
};

/** A desktop notification (akashvani answers notify-send). Never throws. */
export function notify(title: string, body: string): void {
  try {
    const p = spawn("notify-send", ["--app-name=Sārathi", title, body], { stdio: "ignore" });
    p.on("error", () => {});
    p.unref();
  } catch {}
}

export class Scheduler {
  private jobs: Cron[] = [];
  constructor(
    private store: Store,
    private models: Models,
    private log: (m: string) => void,
    private ctx?: Ctx,
  ) {}

  async start(): Promise<void> {
    this.stop();
    const u = await this.store.user();
    const s = u.settings as Partial<Times>;
    const t = { ...DEFAULT_TIMES, ...s };
    const opts = {
      timezone: u.timezone,
      protect: true,
      catch: (e: unknown) => this.log(`scheduled job failed: ${String(e)}`),
    };
    this.jobs = [
      new Cron(cronAt(t.morningAt), opts, () => this.morning()),
      new Cron(cronAt(t.sandhyaAt), opts, () => this.sandhya()),
      new Cron(cronAt(t.planAt), opts, () => this.plan()),
    ];
    if (this.ctx) {
      const ctx = this.ctx;
      // jobs on the same minute run in order, one after another: the calendar's first
      const order = [...FEATURES].sort(
        (a, b) => Number(b.name === "calendar") - Number(a.name === "calendar"),
      );
      const groups = new Map<
        string,
        { feature: string; run: (c: Ctx) => Promise<void>; name: string }[]
      >();
      for (const f of order)
        for (const j of f.jobs ?? []) {
          const at = j.setting ? ((s as Record<string, unknown>)[j.setting] ?? j.fallback) : null;
          const pattern = typeof at === "string" ? cronAt(at) : j.cron;
          if (!pattern) continue;
          groups.set(pattern, [
            ...(groups.get(pattern) ?? []),
            { feature: f.name, run: j.run, name: j.name },
          ]);
        }
      for (const [pattern, list] of groups)
        this.jobs.push(
          new Cron(pattern, opts, async () => {
            for (const j of list)
              try {
                await j.run(ctx);
              } catch (e) {
                this.log(`${j.feature}/${j.name} failed: ${String(e)}`);
              }
          }),
        );
    }
    this.log(
      `rhythm: morning ${t.morningAt}, Sandhyā ${t.sandhyaAt}, plan ${t.planAt} (${u.timezone})`,
    );
  }

  stop(): void {
    for (const j of this.jobs) j.stop();
    this.jobs = [];
  }

  async morning(): Promise<void> {
    const v = await this.store.todayView();
    if (!v.karma.length)
      return notify(
        "Sārathi",
        "Nothing is planned for today yet. Tell me what you want to get done.",
      );
    const first = v.next;
    notify(
      `Sārathi: ${v.karma.length} ${v.karma.length === 1 ? "task" : "tasks"} today`,
      first ? `First: ${first.at ? `${first.at} ` : ""}${first.title}` : "All done already.",
    );
  }

  async sandhya(): Promise<void> {
    const v = await this.store.todayView();
    const done = v.karma.filter((k) => k.status === "done").length;
    const review = await this.store.reviewOf(v.day);
    if (review?.closedAt && review.expensesLogged) return;
    notify(
      "Evening review",
      `${done} of ${v.karma.length} tasks done. Review the day and log today's expenses.`,
    );
  }

  private feature(): Ctx {
    return this.ctx ?? { ...silentCtx(this.store, this.models), log: this.log, notify };
  }

  /**
   * The night: the calendar first (tomorrow's meetings), then today scored
   * (predictions, deviations, rewards), then tomorrow built unless it already
   * has karma (set by an agent or by hand), then the after-plan steps.
   */
  async plan(): Promise<void> {
    const ctx = this.feature();
    const tomorrow = addDays(await this.store.today(), 1);
    try {
      const r = await calendarSync(ctx, { replan: false });
      if (!r.skipped) this.log(`calendar: ${r.changed} change(s)`);
    } catch (e) {
      this.log(`calendar sync failed: ${String(e)}`);
    }
    try {
      await nightBeforePlan(ctx);
    } catch (e) {
      this.log(`rhythm (scoring the day) failed: ${String(e)}`);
    }
    if ((await this.store.day(tomorrow)).length) {
      this.log(`tomorrow (${tomorrow}) already has karma; not re-planning`);
      await afterPlan(this.store, this.models, tomorrow, this.log);
      return;
    }
    try {
      const r = await planDay(this.store, this.models, tomorrow, { log: this.log });
      this.log(`planned ${tomorrow}: ${r.karma.length} karma (plan v${r.plan.version})`);
      notify("Tomorrow is ready", r.plan.summary);
    } catch (e) {
      this.log(`planning ${tomorrow} failed: ${String(e)}`);
      await this.store.say(
        "system",
        `I couldn't build tomorrow's plan: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`,
      );
    }
  }
}
