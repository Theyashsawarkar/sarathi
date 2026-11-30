/**
 * `sarathi`: the CLI. Everything works from the terminal alone; the daemon
 * is only needed for the dashboard, the phone, agents over pranali and the
 * timed jobs.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { addDays, rupees } from "@sarathi/core";
import { AREAS, type Area } from "@sarathi/protocol";
import { Command } from "commander";
import { chat, planDay } from "./brain.js";
import { open, PORT, runDaemon, runStdioMcp } from "./daemon.js";
import { FEATURES } from "./features/index.js";
import { type Ctx, silentCtx } from "./features/types.js";
import { notify } from "./scheduler.js";
import { GITA_TARBALL, importGita } from "./verses.js";

const program = new Command()
  .name("sarathi")
  .description("Sārathi: your charioteer. Plans your days, watches, and guides.")
  .version("0.2.0");

/** Runs a command with the store open, and closes it after. */
const withStore =
  <A extends unknown[]>(fn: (o: ReturnType<typeof open>, ...a: A) => Promise<void>) =>
  async (...a: A) => {
    const o = open();
    try {
      await fn(o, ...a);
    } catch (e) {
      console.error(`sarathi: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    } finally {
      await o.close();
    }
  };

const MARK: Record<string, string> = { done: "✓", skipped: "–", moved: "→", pending: "○" };
const tty = process.stdout.isTTY;
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const green = (s: string) => (tty ? `\x1b[32m${s}\x1b[0m` : s);
const blue = (s: string) => (tty ? `\x1b[38;5;75m${s}\x1b[0m` : s);

program
  .command("daemon")
  .description(
    "Run the service: dashboard and API on 127.0.0.1:4317, MCP for agents, the day's rhythm",
  )
  .action(() => runDaemon());

program
  .command("mcp")
  .description(
    "MCP for an agent: through pranali to the daemon, or served here when no daemon runs",
  )
  .option("--agent <name>", "the agent's name, recorded as the author of its plans", "agent")
  .option("--stdio", "serve the tools from this process (no daemon)")
  .action((o: { agent: string; stdio?: boolean }) => {
    if (o.stdio) return runStdioMcp(o.agent);
    const self = [process.execPath, process.argv[1] as string];
    const child = spawn(
      "pranali",
      ["sarathi", "--agent", o.agent, "--fallback", ...self, "mcp", "--stdio", "--agent", o.agent],
      { stdio: "inherit" },
    );
    child.on("error", () => void runStdioMcp(o.agent));
    child.on("exit", (code) => process.exit(code ?? 0));
  });

program
  .command("today [day]")
  .description("Today's karma, level, tapas and money")
  .action(
    withStore(async ({ store }, day?: string) => {
      const v = await store.todayView(day);
      console.log(
        `${v.day} · adhyāya ${v.level.adhyaya} ${v.level.name} (${v.level.into}/${v.level.needed}) · tapas ${v.tapas} · puṇya today ${v.punyaToday}`,
      );
      if (v.money)
        console.log(
          `money: ${rupees(v.money.spent)} of ${rupees(v.money.allowance)} today, ${rupees(v.money.left)} left`,
        );
      if (!v.karma.length)
        console.log(
          dim("no karma for this day: `sarathi plan` builds one, or talk with `sarathi say`"),
        );
      for (const k of v.karma) {
        const line = `${MARK[k.status] ?? "?"} ${String(k.id).padStart(4)}  ${k.at ?? "     "}  ${k.title} ${dim(`(${k.area}, ${k.minutes} min, ${k.punya} puṇya)`)}`;
        console.log(k.status === "done" ? green(line) : k.status === "pending" ? line : dim(line));
      }
      if (v.verse)
        console.log(
          `\n${blue(v.verse.sanskrit)}\n${dim(`${v.verse.id}: ${v.verse.translation ?? ""} (${v.verse.translator ?? "?"})`)}`,
        );
    }),
  );

program
  .command("done <id>")
  .description("Mark karma done, with the feedback card")
  .option("-e, --effort <n>", "effort 1–5")
  .option("-m, --mood <n>", "mood 1–5")
  .option("-n, --note <text>", "a note")
  .action(
    withStore(
      async ({ store }, id: string, o: { effort?: string; mood?: string; note?: string }) => {
        const k = await store.complete(Number(id), {
          ...(o.effort ? { effort: Number(o.effort) } : {}),
          ...(o.mood ? { mood: Number(o.mood) } : {}),
          ...(o.note ? { note: o.note } : {}),
        });
        console.log(green(`✓ ${k.title}  +${k.punya} puṇya`));
      },
    ),
  );

program
  .command("skip <id> [reason...]")
  .description("Skip karma (the reason is kept and asked about)")
  .action(
    withStore(async ({ store }, id: string, reason: string[]) => {
      const k = await store.skip(Number(id), reason.join(" ") || undefined);
      console.log(`– skipped ${k.title}`);
    }),
  );

program
  .command("add <title...>")
  .description("Add a karma")
  .option("-a, --area <area>", `one of ${AREAS.join(", ")}`, "habits")
  .option("-t, --at <HH:MM>", "time")
  .option("-m, --minutes <n>", "minutes", "15")
  .option("-d, --day <YYYY-MM-DD>", "day (default today)")
  .action(
    withStore(
      async (
        { store },
        title: string[],
        o: { area: string; at?: string; minutes: string; day?: string },
      ) => {
        const k = await store.addKarma(o.day ?? (await store.today()), {
          area: o.area as Area,
          title: title.join(" "),
          minutes: Number(o.minutes),
          ...(o.at ? { at: o.at } : {}),
        });
        console.log(`○ ${k.id} ${k.title} (${k.day})`);
      },
    ),
  );

program
  .command("spend <amount> <category> [note...]")
  .description("Log an expense in rupees")
  .option("-d, --day <YYYY-MM-DD>", "day (default today)")
  .action(
    withStore(
      async ({ store }, amount: string, category: string, note: string[], o: { day?: string }) => {
        const e = await store.addExpense({
          amount: Number(amount),
          category,
          ...(note.length ? { note: note.join(" ") } : {}),
          ...(o.day ? { day: o.day } : {}),
        });
        const m = await store.money(e.day);
        console.log(
          `${rupees(e.amountPaise)} on ${e.category}${m.today ? ` · ${rupees(m.today.left)} left today` : ""}`,
        );
      },
    ),
  );

program
  .command("nospend [day]")
  .description("Confirm nothing was spent on a day (the nightly log)")
  .action(
    withStore(async ({ store }, day?: string) => {
      await store.confirmNoSpend(day ?? (await store.today()));
      console.log("logged: no spending");
    }),
  );

program
  .command("money [day]")
  .description("The month's money and today's allowance")
  .action(
    withStore(async ({ store }, day?: string) => {
      const m = await store.money(day ?? (await store.today()));
      console.log(
        `${m.month}: income ${rupees(m.income)} · fixed ${rupees(m.fixed)} · saving ${rupees(m.saving)} · flexible ${rupees(m.flex)} · spent ${rupees(m.spentMonth)}`,
      );
      if (m.today)
        console.log(
          `today: ${rupees(m.today.spentToday)} of ${rupees(m.today.allowance)}${m.today.runsOutOn ? ` · at this pace it runs out on ${m.today.runsOutOn}` : ""}`,
        );
      else console.log(dim("no flexible budget yet: sarathi budget flex <category> <amount>"));
      for (const c of m.byCategory)
        console.log(
          `  ${c.category.padEnd(12)} ${rupees(c.paise).padStart(9)}${c.budget ? dim(` of ${rupees(c.budget)}`) : ""}`,
        );
    }),
  );

program
  .command("budget <kind> <category> <amount>")
  .description("Set a budget line in rupees: kind is income, fixed, flex or saving")
  .option("--month <YYYY-MM>", "month (default this one)")
  .action(
    withStore(
      async ({ store }, kind: string, category: string, amount: string, o: { month?: string }) => {
        const month = o.month ?? (await store.today()).slice(0, 7);
        await store.setBudget({ month, kind: kind as "income", category, amount: Number(amount) });
        console.log(`${month} ${kind} ${category}: ₹${Number(amount).toLocaleString("en-IN")}`);
      },
    ),
  );

program
  .command("say <text...>")
  .description("Talk with Sārathi (Saṃvāda)")
  .action(
    withStore(async ({ store, models }, text: string[]) => {
      const r = await chat(store, models, text.join(" "));
      console.log(blue(r.reply));
      if (r.verse) {
        const v = await store.verse(r.verse);
        if (v)
          console.log(
            `\n${blue(v.sanskrit)}\n${dim(`${v.id}: ${v.translation ?? ""} (${v.translator ?? "?"})`)}`,
          );
      }
      const did = r.actions.map(
        (a) => `${a.ok ? "✓" : "✗"} ${a.type}${a.error ? ` (${a.error})` : ""}`,
      );
      if (did.length || r.learnt)
        console.log(
          dim([...did, r.learnt ? `learnt ${r.learnt}` : ""].filter(Boolean).join(" · ")),
        );
    }),
  );

program
  .command("plan [day]")
  .description("Build a day's karma with the planner model (tomorrow by default)")
  .action(
    withStore(async ({ store, models }, day?: string) => {
      const r = await planDay(store, models, day);
      console.log(
        `plan v${r.plan.version} for ${r.day} (${r.plan.author}): ${r.plan.summary}\n${dim(r.plan.reason)}`,
      );
      for (const k of r.karma)
        console.log(
          `○ ${String(k.id).padStart(4)}  ${k.at ?? "     "}  ${k.title} ${dim(`(${k.area}, ${k.minutes} min)`)}`,
        );
      if (r.message) console.log(`\n${blue(r.message)}`);
    }),
  );

program
  .command("review [day]")
  .description("Sandhyā: close a day")
  .option("-m, --mood <n>", "mood 1–5")
  .option("-e, --energy <n>", "energy 1–5")
  .option("-w, --win <text>", "the day's win")
  .option("-s, --struggle <text>", "the day's struggle")
  .option("-n, --note <text>", "anything else")
  .action(
    withStore(async ({ store }, day: string | undefined, o: Record<string, string | undefined>) => {
      const d = day ?? (await store.today());
      const r = await store.review({
        day: d,
        ...(o.mood ? { mood: Number(o.mood) } : {}),
        ...(o.energy ? { energy: Number(o.energy) } : {}),
        ...(o.win ? { win: o.win } : {}),
        ...(o.struggle ? { struggle: o.struggle } : {}),
        ...(o.note ? { note: o.note } : {}),
      });
      console.log(
        `Sandhyā for ${d} closed${r.expensesLogged ? "" : " · expenses not logged yet: sarathi spend … or sarathi nospend"}`,
      );
    }),
  );

const verses = program.command("verses").description("The verse library");
verses
  .command("import")
  .description(
    "Import the Bhagavad Gītā from the published dataset (downloads it unless --from is given)",
  )
  .option("--from <dir>", "an unpacked copy of vedicscriptures/bhagavad-gita-data")
  .action(
    withStore(async ({ store }, o: { from?: string }) => {
      let dir = o.from;
      let tmp: string | null = null;
      if (!dir) {
        const cache = join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "sarathi");
        mkdirSync(cache, { recursive: true });
        tmp = mkdtempSync(join(cache, "gita-"));
        const r = await fetch(GITA_TARBALL);
        if (!r.ok) throw new Error(`download failed: ${r.status}`);
        writeFileSync(join(tmp, "gita.tgz"), Buffer.from(await r.arrayBuffer()));
        execFileSync("tar", ["xzf", "gita.tgz", "--no-same-owner"], { cwd: tmp });
        dir = join(tmp, "bhagavad-gita-main");
      }
      try {
        console.log(`${await importGita(store, dir)} verses imported`);
      } finally {
        if (tmp) rmSync(tmp, { recursive: true, force: true });
      }
    }),
  );
verses
  .command("show <id>")
  .description('Show a verse, e.g. "BG 2.47"')
  .action(
    withStore(async ({ store }, id: string) => {
      const v = await store.verse(id.startsWith("BG") ? id : `BG ${id}`);
      if (!v) throw new Error(`${id} isn't in the library (sarathi verses import)`);
      console.log(
        `${blue(v.sanskrit)}\n${v.transliteration ?? ""}\n\n${v.translation ?? ""}\n${dim(`${v.translator ?? ""} · ${v.source}`)}`,
      );
    }),
  );

program
  .command("models")
  .description("Which model each AI job uses, in order, and which can run now")
  .action(
    withStore(async ({ models, store }) => {
      for (const job of Object.keys(models.config.jobs)) {
        console.log(job);
        for (const t of models.targets(job))
          console.log(
            `  ${t.unavailable ? "✗" : "✓"} ${t.target}${t.unavailable ? dim(`  ${t.unavailable}`) : ""}`,
          );
      }
      console.log(
        dim(
          `spent in the last 24 h: $${(await store.spentTodayUsd()).toFixed(4)} of $${models.config.dailyUsdCap}`,
        ),
      );
    }),
  );

const watchCmd = program
  .command("watch")
  .description("Sākṣī: the watchers (music, agent chats, screen time)");
watchCmd
  .command("status")
  .description("Each watcher's state (from the daemon) and what each source has written")
  .action(
    withStore(async ({ store }) => {
      type W = { name: string; state: string; why?: string; events: number };
      const r = await fetch(`http://127.0.0.1:${PORT}/api/sakshi/status`, {
        signal: AbortSignal.timeout(1500),
      }).catch(() => null);
      const watchers = r?.ok ? ((await r.json()) as { watchers: W[] }).watchers : null;
      if (!r) console.log(dim("the daemon isn't running: watchers are off"));
      else if (!watchers)
        console.log(dim("the running daemon is older than the watchers: restart it"));
      else if (!watchers.length)
        console.log(dim("the daemon runs with the watchers off (SARATHI_WATCH)"));
      for (const w of watchers ?? [])
        console.log(
          `${w.state === "on" ? green("●") : dim("○")} ${w.name.padEnd(7)} ${w.state.padEnd(10)} ${dim(`${w.events} since start${w.why ? ` · ${w.why}` : ""}`)}`,
        );
      const sources = await store.sakshiSources();
      if (!sources.length) console.log(dim("no events yet"));
      for (const s of sources)
        console.log(
          `  ${s.source.padEnd(7)} ${String(s.total).padStart(7)} events · ${s.last24h} in 24 h · last ${s.lastAt ? new Date(s.lastAt).toLocaleString() : "never"}`,
        );
    }),
  );
watchCmd
  .command("summary [day]")
  .description("A day's totals: music, agent prompts per project, screen time per app")
  .action(
    withStore(async ({ store }, day?: string) => {
      const s = await store.sakshiSummary(day ?? (await store.today()));
      console.log(
        `${s.day} · music ${s.music.minutes} min (${s.music.plays} plays) · agents ${s.agent.prompts} prompts · screen ${s.screen.minutes} min`,
      );
      for (const a of s.music.topArtists)
        console.log(`  ♪ ${a.artist} ${dim(`${a.minutes} min, ${a.plays} plays`)}`);
      for (const p of s.agent.projects)
        console.log(`  ▸ ${p.project} ${dim(`${p.prompts} prompts, ${p.replies} replies`)}`);
      for (const a of s.screen.apps.slice(0, 10))
        console.log(`  ▢ ${a.app} ${dim(`${a.minutes} min`)}`);
    }),
  );

program
  .command("events")
  .description("What the watchers saw, newest first")
  .option("-s, --source <source>", "music, agent or screen")
  .option("-k, --kind <kind>", "play, user, assistant, focus…")
  .option("-q, --search <words>", "search the event's data (every word, any order)")
  .option("--oldest", "oldest first")
  .option("-n, --limit <n>", "how many", "30")
  .option("--json", "print JSON")
  .action(
    withStore(
      async (
        { store },
        o: {
          source?: string;
          kind?: string;
          search?: string;
          oldest?: boolean;
          limit: string;
          json?: boolean;
        },
      ) => {
        const rows = await store.events({
          ...(o.source ? { source: o.source } : {}),
          ...(o.kind ? { kind: o.kind } : {}),
          ...(o.search ? { q: o.search } : {}),
          sort: o.oldest ? "oldest" : "newest",
          limit: Number(o.limit) || 30,
        });
        if (o.json) return console.log(JSON.stringify(rows, null, 1));
        if (!rows.length)
          console.log(dim(o.search ? `no events match “${o.search}”` : "no events yet"));
        for (const e of rows) {
          const d = e.data as Record<string, unknown>;
          const mins = e.endAt
            ? ` ${Math.round((e.endAt.getTime() - e.at.getTime()) / 6000) / 10} min`
            : "";
          const what =
            e.source === "music"
              ? `${d.artist ? `${d.artist} – ` : ""}${d.title} ${dim(`(${d.player})`)}`
              : e.source === "agent"
                ? `${dim(`${d.project ?? ""}:`)} ${String(d.text ?? "")
                    .replace(/\s+/g, " ")
                    .slice(0, 100)}`
                : e.source === "screen"
                  ? `${d.app} ${dim(String(d.title ?? "").slice(0, 80))}`
                  : JSON.stringify(d).slice(0, 100);
          console.log(`${dim(e.at.toLocaleString())} ${e.source}/${e.kind}${dim(mins)}  ${what}`);
        }
      },
    ),
  );

program
  .command("status")
  .description("A one-line state of things")
  .action(
    withStore(async ({ store }) => {
      const v = await store.todayView();
      const facts = (await store.facts()).length;
      const goals = (await store.goals({ status: "active" })).length;
      const unlogged = await store.unloggedDays(addDays(v.day, -6), addDays(v.day, -1));
      console.log(
        `${v.karma.filter((k) => k.status === "done").length}/${v.karma.length} karma · tapas ${v.tapas} · ${facts} facts · ${goals} goals` +
          (unlogged.length ? ` · expenses not logged on ${unlogged.length} day(s)` : ""),
      );
    }),
  );

const withCtx = <A extends unknown[]>(fn: (ctx: Ctx, ...a: A) => Promise<void>) =>
  withStore(async (o, ...a: A) => {
    const ctx: Ctx = {
      ...silentCtx(o.store, o.models),
      agent: "cli",
      notify,
      log: (m) => console.error(dim(m)),
    };
    await fn(ctx, ...a);
  });
for (const f of FEATURES) f.cli?.(program, withCtx);

program.parseAsync(process.argv);
