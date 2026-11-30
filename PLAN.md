# Life system: plan

Status: **built** (phases 1–9, 2026-11-30; see CHANGELOG.md). Open questions at the end.
Working name: **Sārathi** (सारथि, the charioteer: Kṛṣṇa as Arjuna's friend, elder,
philosopher and the one who drives him into the fight). Not final: confirm with the
user, then follow the `tool-identity` skill (logo, a real *verified* shloka, never
written by us). A fitting candidate to verify: Bhagavad Gītā 6.5, *uddhared
ātmanātmānaṃ* ("lift yourself by yourself").

## What the user asked for

A "System" like the ones in manga: it learns everything about the user, builds a plan
to take them from a life they aren't happy with to one they're proud of, and runs it
with them every day:

1. **Intake**: everything about the user (body, mind, career, money, people, habits).
2. **The plan**: long-term, built from the intake.
3. **Today's tasks**: generated each day from the plan.
4. **Feedback after each task** (gym: how did it go?) and **at the end of the day**.
5. **The plan adjusts** from that feedback.
6. **A voice** that is a friend, a knowledgeable elder, a philosopher or a warrior, as
   the moment needs.
7. **A phone app** for the daily interaction; **a web dashboard** for analytics and
   detailed progress.
8. **Everything in a database.** LLM through **OpenRouter**.
9. **It watches the user's life by itself**: the music they listen to, their chats
   with Claude and other agents on the laptop, and the phone's screen time.
10. **A style coach**: it notes and suggests hairstyles, a skin-care routine, what to
    wear today, and what clothes to buy.
11. **The user can talk to it by voice.** This is a key feature, not an extra:
    speaking to Sārathi should feel like talking to a person.
12. **Connected to Vāgdevī and every Vayu tool**, collecting from all of them.
13. **Books**: it suggests what to read, then discusses each book with the user.
14. **A Discussions section**: only conversation, about anything, analysed
    afterwards to learn about the user.
15. **A detailed Kuṇḍalī of the user**, shown on the dashboard.
16. **Gym**: for each exercise a humanoid figure shows the exact correct form; the
    gym's equipment is known (photos or picked), so workouts use only what's there.
17. **The goal: make the user's life as predictable and trackable as possible.** The
    user doesn't have to follow the plan; when they don't, the system updates itself
    and asks about it in discussions, to learn more about them.

User decisions (2026-11-29):

- **Just the user first, a product later.** Multi-user tables from day one (every row
  has `user_id`), but no sign-up, billing or onboarding for strangers in v1.
- **All four life areas in v1**: body; mind & mood; career & money; relationships &
  habits. Style (looks, grooming, clothes) is added as a fifth area.
- **Voice is a first-class way in**, on the phone and on the laptop.
- **Built on the laptop first.** Postgres and the server run there.
- **The phone talks to the laptop through the ekatva hub** (no networking of its own).
- **Local Claude Code (or another agent) is used through MCP.**
- **No privacy limits inside the system.** It collects everything it can about the
  user, and every brain (OpenRouter or the local agent) sees all of it. There is no
  redaction, no opt-in per source and no hidden text. The only rules kept are the
  global ones: keys and the user's data never go into a git repo, and tests use a
  made-up person.
- Once stable, it becomes **an isolated product** (own server, own transport).

## The theme: the Mahābhārata (the base of everything)

User decision (2026-11-29): the whole system stands on the Mahābhārata. As Śrī Kṛṣṇa
guided Arjuna on the field of Kurukṣetra, Sārathi guides the user. The guidance comes
from the **Bhagavad Gītā** and the wisdom of the scriptures, the ṛṣis and the culture.
Progress is a **divine mission (svadharma)**: the user is the chosen one, Pārtha, and
Sārathi holds the reins. The phone app and the web dashboard both follow this theme.

**The voice.** Sārathi speaks in Kṛṣṇa's manner (calm, warm, sometimes stern, always
on the user's side) and addresses the user as Kṛṣṇa addresses Arjuna, by mood:
*Pārtha* (usual), *Kaunteya* (gentle), *Mahābāho* (when strength is needed),
*Dhanañjaya* (after a win), *Bhārata* (when reminding of duty). Kṛṣṇa's own words
appear **only as real verses** from the Gītā, quoted exactly; Sārathi never puts
invented words in Kṛṣṇa's mouth or in any scripture's.

**The verse library** (a hard rule, as for every tool's shloka): a table of verses
from named works, each one checked against a published edition before it goes in,
holding the Devanagari text, transliteration, a translation that doesn't bend it,
the source (e.g. *Bhagavad Gītā 2.47*) and tags (karma, discipline, grief, food, sleep,
anger, money…). The voice and the planner **pick verses by id**; the app renders the
text from the library, so a model can never misquote. Sources to fill it: the
Bhagavad Gītā first, then the Yoga Sūtras (mind, focus), Vidura Nīti and Chāṇakya
Nīti (money, conduct), the Upaniṣads (self), Āyurveda's dinacaryā (daily routine,
food, skin), and the Mahābhārata's stories (Ekalavya's practice, Arjuna's aim at the
bird's eye, Bhīṣma's vow, Karṇa's loyalty) told as short parables.

**The words of the app**

| Plain idea | In Sārathi |
|---|---|
| the day | **Kurukṣetra, day N**: today's field |
| tasks / quests | **karma** (today's duties); the main one is *pradhāna karma* |
| XP | **puṇya** |
| streak | **tapas** (days of steady effort) |
| levels | the **18 adhyāyas of the Gītā**, from *1. Arjuna-viṣāda* (despair, where the journey starts: the life you're not happy with) to *18. Mokṣa-sannyāsa* (freedom); each stage unlocks its chapter's teaching. At the end, Arjuna's words: *naṣṭo mohaḥ smṛtir labdhā* (18.73) |
| status window | **Rathī**: your standing as a warrior |
| stats | **Bala** (strength), **Buddhi** (focus, wisdom), **Kauśala** (skill: *yogaḥ karmasu kauśalam*, 2.50), **Sambandha** (bonds), **Tejas** (presence) |
| day 0 | **Viṣāda**: honestly seeing where you stand, as Arjuna did in chapter 1 |
| talk | **Sārathi**: speak to your charioteer |
| discussions | **Saṃvāda** (the Gītā itself is a saṃvāda) |
| "why?" talks | **Viṣāda moments**: when you set the bow down, and why |
| night review | **Sandhyā**: the evening reflection |
| morning | **Brahma-muhūrta**: the briefing, a conch to start the day |
| weekly / monthly review | **Saptāha** / **Parva** (the Mahābhārata has 18 parvas) |
| a big push | **Kurukṣetra: 18 days**, an 18-day challenge (the war lasted 18 days) |
| body / gym | **Śarīra** / **Vyāyāma**; the gym is your **akhāḍā** |
| money | **Artha** (Vidura's and Chāṇakya's counsel) |
| skin care, daily routine | **Dinacaryā** (Āyurveda's daily routine) |
| style | **Alaṅkāra**; your colours: **Raṅga**; wardrobe: **Vastra** |
| books | **Svādhyāya** (self-study); scriptures are suggested beside modern books |
| watchers | **Sākṣī**: the witness |
| plan history | **Yātrā**: the journey |
| records | **Itihāsa**: "so it was" |
| the four life aims | dashboard groups areas by **Dharma, Artha, Kāma, Mokṣa** |

**The four modes of the one voice**: Kṛṣṇa as **Sakhā** (friend: *bhakto 'si me sakhā
ceti*, 4.3), as **Guru** (teacher of the Gītā: planning, career, health), as the
**Ṛṣi's counsel** (Vyāsa, Vidura, Patañjali, Chāṇakya: low days, money, the mind),
and as the one who calls the **Yoddhā** to rise (*klaibyaṃ mā sma gamaḥ pārtha*, 2.3:
the gym, procrastination).

**The look.** Still Vayu's Spatial look: rounded, calm, colour only for meaning. The
theme lives in the words, the verses (Devanagari with transliteration and meaning),
and a few symbols: the chariot wheel (the brand mark and the stage ring), the conch
(start of day), Arjuna's flag, the peacock feather (Sārathi's mark). **One new
meaning colour, Kṛṣṇa's nīla** (a deep peacock blue), marks Sārathi's voice and
scripture, and nothing else.

- **Phone: true dark by default** (pure black, hairline borders) and a **light mode
  like a manuscript**: a warm parchment page, cards a step lighter, dark brown ink,
  meaning colours deepened (Kṛṣṇa's blue becomes indigo ink).
- **Web**: graphite glass in dark, the same parchment in light.

**Kept on the ground.** "The chosen one" means svadharma: your own duty, your own
path (*śreyān sva-dharmo viguṇaḥ*, 3.35), never being above other people. The war is
the inner one (habits, fear, laziness), never against people. In a real crisis the
voice drops the theme, answers plainly with care, and gives real help lines.

## Shape

```
 phone                                       laptop
 Sārathi app ── @ekatva/connect ══ ekatva ══▶ ekatva daemon ── app:sarathi ──┐
 (today, check-ins, feedback,                                                │
  chat, screen time)                                                         ▼
                                                              sarathi daemon (Node/TS)
 browser (laptop) ── http://localhost ──▶ web dashboard ◀──── ├─ domain core (plans, tasks, scoring)
                                                              ├─ Postgres (all data)
 Claude Code / any agent ── MCP (stdio) ──────────────────▶   ├─ MCP server (sarathi mcp)
   + narada, ekatva, sangam MCPs for context                  ├─ scheduler (morning, night, weekly)
                                                              ├─ watchers (music, agent chats,
                                                              │   laptop + phone screen time)
                                                              └─ voice: OpenRouter
```

### Two brains, one store

- **OpenRouter** is the **voice**: the in-app chat, the reply to a check-in, a
  short reflection on a task's feedback. It's fast and always available, with the
  model chosen per job (a cheap model for small talk, a strong one for the night talk).
- **The local agent (Claude Code over MCP)** is the **planner**: the deep jobs that
  need lots of context and tools. These are the intake interview, building the plan,
  the nightly re-plan, and the weekly and monthly reviews. It also reads the user's
  other tools through their MCPs (narada mail/calendar/WhatsApp, ekatva phone, sangam
  PRs, git). The scheduler runs it headless (`claude -p` with an MCP config) at fixed
  times, through vesha so it uses an account with room. The user can also start it by
  hand ("Sārathi, rethink my week").
- Both write only through the **domain core** (the same functions the MCP tools and the
  app use), so the rules hold whoever is talking: a plan change is always versioned
  with a reason, and the user can see and undo it.
- If the planner can't run (the laptop is asleep, or it hits a rate limit), OpenRouter
  does a light re-plan and the deep one runs next time. The fallback chain is Claude
  Code → OpenRouter's strong model → keep yesterday's plan.

### Why through ekatva

ekatva already handles pairing, end-to-end encryption, LAN or tunnel, per-app approval
pinned to the signing certificate, grants and the action log (v0.2.0,
`docs/plans/always-linked-and-the-hub.md`). The phone app calls `app.sarathi.*`; the
daemon registers with `@ekatva/app`. For the product later only the **transport**
changes (ekatva → HTTPS to our server), so keep it behind one `transport` interface
from day one.

- Calls: `today.get`, `task.done`, `task.feedback`, `day.review`, `chat.send`,
  `plan.get`, `checkin.answer`, `usage.upload`...
- Events from the laptop to the phone: "today's plan is ready", "time for the gym",
  nudges. They use `keep`, so they wait for a phone that's away.
- **Offline phone:** the app keeps today's plan and an outbox in expo-sqlite.
  Anything given with no link goes out when ekatva reconnects; ids are made on the
  phone, so a resend never doubles.

## What it watches (sources)

Every source writes `observations` (source, kind, start, end, data), and the planner
and dashboard read those. Every watcher is driven by events, with no polling (the
desktop "fast first" rule).

| Source | How | What it gives |
|---|---|---|
| **Music, laptop** | MPRIS over D-Bus (`PropertiesChanged`): nāda (MPD), browsers, Spotify, any player | track, artist, album, how long it was played, skips, time of day |
| **Music, phone** | nāda mobile's play history (SQLite), sent over ekatva; other phone players later via ekatva's media sessions | the same |
| **Claude Code chats** | inotify on every `~/.claude/projects/*/*.jsonl`, plus each vesha profile's folder; read new lines from the last offset | session, folder/project, the user's messages, the agent's replies, the tools used, duration, account |
| **Other agents** | the same for Codex (`~/.codex/sessions`), Gemini and others when they are installed; one parser per format | the same |
| **Phone screen time** | new ekatva capability: Android `UsageStatsManager` (`PACKAGE_USAGE_STATS`, granted once in settings) in its Kotlin module, sent to `app.sarathi.usage.upload` every hour and at night | per-app time, unlocks, first and last use, night use |
| **Laptop screen time** | sway IPC `subscribe window` (focus changes) and swayidle idle/resume | per-app and per-project time, active vs idle, late nights |
| **Later** | narada (mail, calendar, WhatsApp), git commits, phone steps and sleep, bank SMS through ekatva | work, people, body, money |

What the system does with them:

- **Music → mood and focus.** Mood from the music (tempo, energy and valence from
  the track's metadata or an LLM tag per artist/track, cached), focus sessions
  (music + an active editor), late-night sad loops as an early warning. Compare with
  day reviews (does gym music go with good gym feedback?).
- **Agent chats → career and mind.** A nightly digest: what the user built, what
  they learnt, where they were stuck, which projects got time. It also notices stress
  and frustration in how they write. The planner uses it for career goals ("4 h on
  ekatva, 0 h on the course you planned") and for what to teach next.
- **Screen time → habits.** Doomscrolling minutes, the first app in the morning, use
  after bedtime, the laptop's deep-work vs shallow time. Habit goals ("Instagram
  < 30 min") are scored automatically, not ticked by hand.
- Raw chat text is kept in full (no limits, user's choice). Summaries per day and per
  session are made, so the planner reads summaries first and raw text when it needs to.

## Talking to it (voice, a key feature)

Every screen has the same way in: **hold to talk** (or tap for a live
conversation). Typing is the fallback, not the main path.

**Phone**

- **Hold to talk** (v1): record → send the clip over ekatva → speech to text on the
  laptop → the voice (OpenRouter) answers → text to speech → the reply plays with its
  text on screen. Target: under 2.5 s from letting go to the first word heard.
- **Live conversation** (v2): a call-like screen, with streaming both ways,
  interruption (barge-in) and the persona's own voice. This needs a **streaming
  channel in ekatva** (today's bodies are capped at 1 MB per call, which is fine for
  clips but not for a live stream); plan it with ekatva.
- **Quick voice paths**: the feedback card and the day review accept a spoken answer
  ("gym was good, legs dead, 4 out of 5"); the voice turns it into the fields
  (rating, effort, mood, note).
- The widget's hold-to-talk button opens Sārathi straight into listening (see "The widget").

**Laptop**

- A hotkey opens a small Vyom popup (Spatial glass): hold to talk, the answer spoken
  and shown. The key goes into the keybinding search, described like "Talk to
  Sārathi (hold to speak)".
- `sarathi talk` in the terminal.

**The speech stack** (all on the laptop first, so it's fast and costs nothing per
minute):

- Speech to text: **whisper.cpp** (GPU if available), Hindi, Marathi and English
  mixed, since the user speaks all three.
- Text to speech: a local neural voice (**Kokoro** or **Piper**), with one voice per
  persona mode (a calm elder, a firm warrior), plus a cloud voice from OpenRouter or
  another provider as an option for better quality.
- Everything said is saved (`messages` with an `audio` path and the transcript), so
  it's part of memory and the dashboard like any chat.
- For the product later: speech moves to the server (or a hosted speech API).

## The style coach (looks, grooming, clothes)

- **Intake**: a few photos (face front and side, hair, full body), skin type and
  concerns, hair type, body measurements, budget, the style the user likes (and
  dislikes), and their usual days (office, gym, outings). A vision model through
  OpenRouter reads the photos: face shape, hair density, skin concerns, body type,
  colours that suit them.
- **Hairstyle**: suggestions that fit their face shape and hair, with reference
  pictures and what to tell the barber; when the next cut is due; a progress photo
  each month to compare.
- **Skin care starts from what you already do**: the intake asks for your current
  routine (morning and night, each step) and the products you use (photo of the
  label or the name; the ingredients are read from it), plus your skin type and
  concerns. From there it keeps what works, flags clashes (two exfoliants the same
  night, retinoid with an acid), fills gaps (sunscreen first), and changes one thing
  at a time, so effects can be seen. The routine becomes AM/PM quests, products are
  tracked (when opened, when they run out), and progress photos are taken every 2
  weeks. It refers to a dermatologist for anything medical (acne that scars, rashes,
  moles).
- **Wardrobe**: the user photographs each piece of clothing once; the vision model
  tags it (type, colour, fit, formality, season), and the result is the `wardrobe`.
- **Your colour palette**: from the photos (skin undertone, contrast between hair,
  skin and eyes, eye colour), it finds a seasonal palette (e.g. "Deep Autumn: warm,
  deep, muted") and shows swatches: **best colours**, **neutrals** to build on, and
  **colours to avoid** near the face. Re-checked if the user's look changes (tan,
  hair, beard).
- **Wardrobe breakdown**: every piece is sorted by **palette fit** (in palette /
  neutral / off palette), **occasion** (office, casual, gym, festive/ethnic, formal,
  date, travel), **colour**, **type** (tops, bottoms, layers, shoes, ethnic), **season**
  and **times worn**. It shows where you have plenty and where you're thin ("2 formal
  pieces, but 6 client meetings a month"). The gaps feed "what to buy", and every
  buy suggestion is in your palette.
- **What to wear today**: chosen in the morning plan from today's weather (Open-Meteo,
  no key needed), the day's calendar (client meeting, gym, a date), what was worn in
  the last days, and what's clean. Shown as a card ("navy overshirt + grey chinos +
  white sneakers: 31°C, client call at 3"). Feedback ("felt great" / "too warm")
  trains it.
- **What to buy**: gaps in the wardrobe (no formal shoes, only one pair of jeans),
  pieces that would make the most new outfits, within the money plan's budget, as a
  ranked shopping list with links. Purchases go into the wardrobe and the money area.
- **Grooming quests**: haircut due, beard trim, nails, a new skin-care step: part of
  the daily quests and the Presence/Charisma stat.

## Vayu: every tool is a source

Each Vayu tool gets a small **emit hook**, a shared client like ekatva's (Python,
Go and TS, one file each) that sends events to the Sārathi daemon's local socket
as they happen. Readers backfill history from tools that already have an MCP
server or keep state. Nothing polls.

| Tool | What Sārathi learns |
|---|---|
| Vāgdevī | books, pages read per day, pace, highlights, finished/dropped |
| darshan | PDFs and documents opened, for how long |
| nāda, rāga | music; YouTube watched |
| drishya | videos watched |
| narada | mail, Google Chat, WhatsApp: who you talk to, how often, the calendar |
| vaikhari | what you post on X and LinkedIn |
| sangam | PRs reviewed and merged |
| vesha + agent transcripts | Claude usage per account, what was worked on |
| sutradhar | browser history, time per site |
| akashvani | notifications: how often you're interrupted |
| ekatva | the phone: screen time, calls, SMS, bank alerts, Health Connect |
| sway / swayidle | laptop sessions, focus, idle, late nights |

## Starting point and the first 2 weeks

- **Day 0 assessment**: photos (face, hair, body), measurements, a short fitness test
  (push-ups, plank, a timed 1 km), a money snapshot, and a 1–10 rating of each area
  (a "wheel of life"). It's repeated every month, so progress always has a baseline.
- **Observe first**: for the first 2 weeks it only watches and asks light questions,
  learning the user's real rhythm (sleep, work, gym, screen). The first real plan is
  built from that, not guessed.

## Predictability (the core goal)

- Every night it **predicts tomorrow**: the chance each quest gets done, mood,
  energy, bedtime, screen time.
- The next night it **compares** prediction with reality. Every miss becomes a
  `deviation` (what was planned, what happened, a guessed reason).
- Deviations are asked about in **"Why?" discussions**, and the answer and its
  reason become patterns ("the gym fails after Sunday nights past 1 am").
- The dashboard shows a **predictability score** (how well it predicted the week)
  rising over months, and the patterns found. When the user deviates, the plan
  updates to the life they really live, and nobody is blamed.

## Discussions

> Since 2026-11-29 these all happen inside **Saṃvāda, the one chat** (see that
> section); there is no separate discussions list. The kinds below are what the
> system asks about in the chat.

A section of its own: only conversation, voice or text.

- **Open**: about anything; the user starts it, or Sārathi offers a topic.
- **Book**: after some chapters or the end of a book, using the highlights.
- **Why?**: about a deviation. At most one a day, never right after a bad moment,
  always easy to skip.
- **Getting to know you**: a queue of questions the system still has.

After each one the planner pulls out topics, opinions, values, knowledge, mood,
thinking style and contradictions. These go into `profile_facts`, `memories` and
the Kuṇḍalī.

## Books (with Vāgdevī)

- It reads Vāgdevī's data: what's read, pace, highlights, finished and dropped.
- It suggests books from goals, plan gaps and discussions ("you keep coming back to
  discipline"), and each suggestion lands in Vāgdevī as "Sārathi suggests"
  (through the ekatva hub).
- Reading quests (pages a day), then a book discussion every few chapters.

## The Kuṇḍalī (जीवन कुण्डली)

The North Indian 12-house chart, filled from the user's data, not from planets:

| House | Life domain |
|---|---|
| 1 | self, body, presence |
| 2 | money, savings, speech |
| 3 | courage, discipline, effort |
| 4 | home, mother, peace |
| 5 | learning, creativity, books |
| 6 | health, habits, daily routine |
| 7 | partner, close bonds |
| 8 | big changes, crises, recovery |
| 9 | philosophy, dharma, mentors |
| 10 | career, work, reputation |
| 11 | friends, network, gains |
| 12 | sleep, rest, spirit, losses |

- Each house: a score, its trend, the key facts behind it.
- In place of the planets, the user's **strengths and patterns** sit in their houses
  ("discipline strong in the 10th, weak in the 6th").
- A full report with it: personality (from discussions and writing), values,
  triggers, best hours, the people map, risks.
- Rebuilt every week; older versions are kept, so the chart can be compared over time.
- Optional later layer: the real Vedic birth chart (birth date, time, place),
  shown separately for interest and never used for planning.

## Gym

- **Equipment**: per place (gym, home, travel). Photograph the gym once and a vision
  model proposes the machines (the user confirms), or pick from a catalog with
  pictures. Weight ranges too (dumbbells 2.5–30 kg). Workouts use only the place's
  equipment.
- **Exercise animations**: a 3D humanoid shows each exercise with correct form,
  rotatable, slow motion, front and side views, working muscles highlighted, and 2–3
  form cues ("elbows at 45°"). It starts from a **licensed 3D exercise-animation
  pack** (correct form, ready); our own mannequin in the app's style comes later
  (motion from reference videos, cleaned up in Blender). The 3D view is built with
  three.js (expo-gl on the phone), with pre-rendered video loops as the fallback.
- **Every exercise is explained in full**, beside the animation:
  - **Posture / setup**: where the hands, feet, back and head go before the first
    rep.
  - **Procedure**: the movement step by step, with the tempo (e.g. 2 s down, 1 s up).
  - **Breathing**: when to inhale and exhale (usually in on the way down, out on the
    effort), when to brace the core, and never holding the breath on light work.
  - **Common mistakes** (flared elbows, sagging hips) and **easier / harder
    variations** (knee push-up, decline push-up).
  - During a set the voice can **speak the cues** ("breathe in, lower… out, push"),
    paced to the tempo.
- **The workout follows a programme**: sets × reps (or time), target weight and RPE,
  tempo where it matters, supersets and circuits, and progressive overload, with
  lighter weeks built in and injuries asked about.
- **Rest is decided too**: the system sets the rest between sets and between
  exercises from the goal (strength 2–3 min, muscle 60–90 s, endurance 30–45 s),
  the exercise (heavy compound lifts rest longer), the last set's RPE, and how rested
  you are today.
- **A rest timer** starts by itself when a set is logged: a big countdown, **−15 s /
  +15 s**, Skip, a vibration and sound at 10 s and at 0, and the next set shown
  (reps, weight). It runs in the background and on the lock screen, as an Android
  notification with the buttons.
- **Everything is logged** per set: planned and actual reps, weight, RPE, planned
  rest, actual rest, and every adjustment (+15, −15, skip). Later analysis looks at
  how rest affects the next set (reps lost after short rest), which exercises you
  always rest longer on, fatigue across a session, and rest on bad-sleep days. The
  programme learns from it ("you add 30 s on 80% of squat sets, so squat rest is now
  2:30").
- Later: a form check with the phone camera (pose detection on the phone counts reps
  and flags a sagging back).

## Food

- A protein and calorie target from the body goals, simple Indian meal suggestions
  (mess/tiffin friendly), and meals logged by photo (a vision model estimates them;
  the user corrects).

## Health data, money and recovery

- **Android Health Connect** (through ekatva): steps, sleep, heart rate, weight from
  any watch or scale.
- **Money, micro-managed** (from monthly income down to each day):
  - **Setup**: monthly income (salary day, other income), fixed costs (rent, EMIs,
    bills, subscriptions), savings and investment goals, debts.
  - **The month's budget**: per category (food, travel, shopping, fun, family…),
    and from it a **daily allowance** ("₹420 left for today").
  - **The nightly expense log is required**: in the night review, every expense of
    the day is logged before the day can close. It's prefilled from bank and UPI
    SMS (through ekatva) for you to confirm and categorise; cash spends are added by
    voice ("200 on lunch, 60 auto") or typed. Takes under a minute.
  - **Tracking**: spend vs the allowance each day, each category vs its budget, the
    month's runway ("at this pace you run out on the 26th"), savings rate, and
    subscriptions.
  - **Patterns**: impulse buys (late night, weekends, after a bad day), food
    delivery vs mood, where money leaks. The planner adjusts budgets and quests
    ("no-spend day", "cook tonight"), and the elder voice explains the why.
- **Burnout guard**: sleep falling + mood falling + late screen time = overload, so
  the plan gets lighter and the voice switches to the friend.

## Saṃvāda: the chat is the centre

The chat with Sārathi is the heart of the app, where the user feels at ease. It's
also the **one place** where the system learns (career, habits, feelings, the
"why?" behind deviations, books), so the user never fills forms.

- **Clean and minimal**: one conversation, full screen, black (or parchment). It has
  the messages, the input with hold-to-talk, and nothing else: no lists of topics,
  no badges, no analysis on screen. Past talks are found by searching, not browsed.
- **The system asks.** Sārathi decides what it needs to know and asks it naturally,
  one question at a time, at a good moment ("You've been in Rust for three weeks.
  How confident are you with lifetimes now?"). A question can be skipped with a
  word. Verses appear inline only when they fit, as a quiet card.
- **Everything is extracted in the background** (facts, skills, values, mood,
  reasons for deviations) into the profile, the skill map and the Kuṇḍalī, and shown
  on the dashboard, never in the chat.
- It replaces the separate "Discussions" list: open talks, book talks, "why?" talks
  and getting-to-know-you questions all happen in this one chat. Voice and text are
  the same conversation.
- It's the centre tab, and the middle button opens it.

## Career: what you know, what's fresh, what's next

- **A skill map** of the user, built from what they actually do: the agent chats
  (what was built, which languages and tools, where they got stuck), git commits,
  books in Vāgdevī, courses, the job they do, and the chat (Sārathi asks).
- For each skill: **level** (from evidence, confirmed in the chat), **last used**,
  **freshness** (fresh / fading if unused for months / **outdated** when the world
  moved on: "you know React 17; React 19 changed forms and actions"), and the evidence.
- **Up to date?** The planner checks current versions and what changed (release
  notes, docs) for the user's main skills, and proposes short refresh karma.
- **What to learn next**: from the career goal, gaps against the jobs the user wants
  (the job-hunt skill's market data), what's rising in their field, and what they
  enjoy. It becomes a learning path with karma (read, build, practise) and a check
  in the chat after each step.
- **Refreshing**: spaced questions in the chat for skills that are fading ("Quick
  one: what does `Pin` guarantee in Rust?"), so knowledge stays alive.
- Tables: `skills` (name, area, level, last used, freshness, evidence), `skill_events`,
  `learning_paths`, `learning_steps`.

## Not tied to any AI provider

Every AI job goes through **one model layer** with adapters, so any provider can be
swapped without touching the app:

| Job | Default | Can be swapped for |
|---|---|---|
| chat voice, quick replies | OpenRouter (any model) | Anthropic, OpenAI, Google, Mistral directly, or a local model (Ollama / llama.cpp) |
| planner (deep work) | Claude Code over MCP | Codex, Gemini CLI, any MCP agent, or the chat model with tools |
| vision (photos, labels, wardrobe) | a vision model via OpenRouter | any vision model, local ones too |
| images (future self, try-on, haircuts) | Gemini's image model | other image models (via OpenRouter or local) |
| speech to text / text to speech | whisper.cpp / Kokoro (local) | cloud speech APIs |
| embeddings (memory search) | local model | any embeddings API |

- A config file maps each job to a provider and model, with **fallbacks** (if one
  is down or over budget, the next one is used).
- Prompts and tool definitions are written provider-neutral; MCP is the agents'
  common language.
- A small **eval set** (made-up days, chats, photos) is run against a new model before
  switching, so quality is checked, not guessed.
- Costs are tracked per job and per provider, with a monthly cap.

## Darśana: seeing what you'll become (Gemini images)

As Kṛṣṇa showed Arjuna his true form (Viśvarūpa-darśana, Gītā ch. 11), Sārathi shows
the user a vision of where the path leads. **Gemini's image model** (through
OpenRouter with the same key, or the Gemini API directly; the exact model is picked
at build time) edits the user's own photos, keeping the person and changing what's
described.

- **Future self**: from the day-0 photos and the plan's real numbers ("−6 kg, +muscle
  in 16 weeks at your current pace"), a picture of the user at a milestone of the
  plan (8, 16, 52 weeks), with the plan's numbers beside it. It's regenerated as real
  progress comes in, and set beside the real progress photos on the dashboard (then
  vs. imagined vs. now). It motivates the morning and the hard days.
- **Try on clothes**: a piece from the shopping list (its product photo or link) or a
  whole suggested outfit, shown on the user's full-body photo, before buying. Also
  the user's own wardrobe pieces combined ("this overshirt with the olive chinos").
- **Haircuts**: the suggested cuts shown on the user's face (front and side), with
  the words to tell the barber. Beard styles too.
- **Ground rules**: every generated image is labelled *imagined* (Gemini also
  watermarks them with SynthID), never shown as a real photo; the future-self
  pictures are kept realistic (from the plan's real numbers and a healthy pace, never
  an extreme body); the user's photos stay in Sārathi's store and are sent only to
  the image model; cost per image is tracked with the other AI costs.
- Tables: `generated_images` (kind: future/try-on/haircut, source photos, prompt,
  model, cost, created, kept).

## The widget (the focus)

The home-screen widget is the main way the user meets Sārathi every day, so it gets
the most care: beautiful, fast, always current, and on the true-dark / parchment
theme.

- **Kurukṣetra (large, 4×4)**: today's karma list with a tap-to-complete checkbox on
  each (no app opening), the stage and puṇya, tapas, the next item with its time,
  today's outfit, the daily allowance left, and the verse of the day. A hold-to-talk
  button opens Sārathi straight into listening.
- **Next karma (medium, 4×2)**: the next duty, a countdown to it, Done / Skip, and
  the one after it.
- **Rest (small, 2×2)**: during a workout it becomes the rest timer (time left,
  −15 / +15).
- **Verse of the day (wide, 4×1)**: one line of the Gītā, chosen for the day.
- **Artha (small, 2×2)**: today's allowance left, and a tap to log a cash expense
  by voice.
- Built as **native Android widgets (Jetpack Glance)**, with the data pushed in by the
  app when anything changes (no widget polling), so they update at once when a
  karma is done anywhere (phone, laptop, calendar). Follows the dark/light mode;
  the edges and corners match Android's widget rounding.

## Google Calendar (both ways)

- **Read**: the user's calendars (events, free/busy, all-day, travel). The planner
  builds the day around them: duties go in the free time, the gym moves when a
  meeting runs late, reading moves to the morning on busy days, outfits follow the
  day's events.
- **Write**: karma can be added to the calendar directly, into a separate
  **"Sārathi" calendar** (easy to show or hide). The user chooses which kinds go
  there (all, only timed ones, only the main karma). New events can also be created
  from the app or by voice ("put a call with Rohan on Friday at 6"), into the user's
  own calendar.
- **Changes flow back**: moving or deleting a Sārathi event in Google Calendar moves
  or skips the karma (and counts as a deviation to learn from); a new meeting that
  clashes makes the planner re-plan the rest of the day.
- **How**: the Google Calendar API from the laptop daemon (OAuth, one Google sign-in,
  the token in `~/.config/sarathi/`; or through narada's Google account once its
  calendar work lands, to share one sign-in). Changes arrive by Calendar's push
  notifications through ekatva's tunnel, with an incremental sync (sync token)
  whenever the daemon wakes, so there's no polling.
- Tables: `calendars`, `calendar_events` (Google id, etag, start, end, kind, linked
  karma).

## The daily loop

```
 23:00* tomorrow is built the night before (the laptop may sleep at 05:00);
 05:00  the morning only refreshes the weather, the outfit and the calendar
 wake   phone: "Today's quests" (3-7 tasks, one main quest, why each matters),
        today's outfit card and the AM skin-care step; or just ask "what's today?"
 day    reminders at each task's time; tap Done/Skip → a 10-second feedback card
        (how it went 1-5, effort, mood, one line or voice note); the voice answers briefly
        watchers fill in the rest by themselves (music, screen time, agent work)
 night  day review (mood, energy, sleep, wins, what got in the way, gratitude) → a talk;
        the system brings what it saw ("3 h on Instagram, 5 h in Claude on ekatva")
 23:00  planner: score the day, update stats, adjust tomorrow and the plan if needed
 Sunday weekly review: what moved, what didn't, one change for next week
 month  monthly review: the plan's phase, goals re-ranked, a letter from the elder
```

Rules for adjusting: small changes (time, volume, order) happen by themselves; big
changes (a new goal, dropping one, a new phase) are proposed and the user accepts them.
No plan should be impossible: if completion falls under ~60% for a week, the plan gets
lighter, not more demanding.

## The "System" layer (manga style)

> Names follow the theme: stages are the 18 adhyāyas, XP is puṇya, the streak is
> tapas, the stats are Bala, Buddhi, Kauśala, Sambandha, Tejas (see "The theme").

- **Stats** per area: Strength/Vitality (body), Focus/Wisdom (mind), Craft/Wealth
  (career & money), Bond/Discipline (people & habits), Presence/Charisma (style).
  They come from real data
  (observations, metrics, feedback), not just ticks.
- **Quests**: daily (today's tasks), main (a milestone), side (optional), and
  **recovery quests** after a bad day (small and kind, never punishment).
- **Levels and XP**, streaks with "rest days" so one miss doesn't break them.
- **Status window** on the phone and the dashboard: level, stats, title, active quests.
- Kept honest: XP comes from feedback and watched data, so ticking alone can't game it.

## The voice (personas)

> Superseded by the theme: one voice, Sārathi in Kṛṣṇa's manner, in four modes
> (Sakhā, Guru, the Ṛṣi's counsel, the call to the Yoddhā). The table below is the
> earlier plain version.

One character, Sārathi, with four modes that the planner and the voice choose between:

| Mode | When | How it talks |
|---|---|---|
| Friend (sakhā) | daily check-ins, a good day | warm, light, celebrates |
| Elder (guru) | planning, money, career, health | practical, knows the field, explains why |
| Philosopher (ṛṣi) | a low day, big questions, the monthly letter | reflective, Gītā/Stoic ideas, never preachy |
| Warrior (yoddhā) | the gym, procrastination, a slipping streak | short, firm, pushes |

The user can pin a mode or say "talk to me like an elder". A **memory** of the person
(facts, what works for them, what hurts) is kept as rows the agent reads and writes, so
it remembers across conversations.

**Safety:** it's not a doctor, therapist or financial adviser, and says so when it
matters. At signs of crisis (self-harm, hopelessness) it stops coaching, answers with
care, and shows real help lines (India: Tele-MANAS 14416). Workout and diet advice
stays general and conservative, and asks about injuries.

## Data (Postgres)

Every table has `user_id` and `created_at`, plus the phone's own id when the phone
created the row.

- `users`, `profile_facts` (key, value, source, confidence, versioned), `memories`
- `areas`, `visions` (the life they want, in their words), `goals` → `milestones` →
  `habits`
- `plans` (versioned: phase, focus, the reason for each change), `plan_changes`
- `days` (date, theme, score), `tasks` (area, quest type, time, why, XP, status),
  `task_feedback` (rating, effort, mood, note, voice note)
- `day_reviews` (mood, energy, sleep, wins, blockers, gratitude, free text)
- `observations` (source, kind, start, end, jsonb data): music plays, agent
  messages, app usage, focus sessions
- `tracks`, `artists` (with mood tags), `agent_sessions` (agent, account, project,
  start, end, summary), `app_usage_daily`
- `metrics` (time series: weight, sleep, steps, money saved, pages read, lifts…),
  `stats` (computed per day)
- `conversations`, `messages` (persona mode, model, tokens, cost, audio path,
  transcript, spoken or typed)
- `appearance_profile` (face shape, hair type, skin type, colours, measurements,
  versioned), `photos` (kind: face/hair/skin/body/outfit, file path, taken at,
  analysis), `wardrobe_items` (photo, type, colour, fit, formality, season, worn
  count, last worn, state), `outfits` (items, date, weather, occasion, feedback),
  `routines` (skin care, grooming), `shopping_list` (item, why, price, link,
  bought)
- `agent_runs` (planner runs: kind, input, output, duration, cost)
- `events` (append-only log of everything, for analytics and undo)

More tables for the new parts: `assessments` (day 0 and monthly), `predictions`,
`deviations`, `patterns`, `discussions` (kind, topic, analysis), `books`,
`reading_sessions`, `highlights`, `kundali_versions` (houses, placements, report),
`places`, `equipment`, `exercises` (animation asset, cues, muscles), `programmes`,
`workouts`, `sets` (planned/actual reps, weight, RPE, planned rest, actual rest),
`rest_adjustments` (+15/−15/skip, when), `palettes` (season, best/neutral/avoid
swatches), `meals`, `income`, `fixed_costs`, `budgets` (month, category, amount), `expenses` (date,
amount, category, note, source: sms/voice/typed, confirmed), `skin_products`
(name, ingredients, opened, runs out), `routine_steps`.

Backups: a daily `pg_dump`, plus an **encrypted offsite copy** (restic to a cloud
bucket), so a dead disk doesn't lose a life's history.

Stack: **Drizzle** (schema in TypeScript, migrations); `observations` is partitioned
by month. **pgvector** is added for memory and chat search. Postgres runs on the
laptop as a native service, with a daily `pg_dump` backup kept outside any repo.

## The apps

**Phone (Expo, like ekatva, nāda and vāgdevī):** a **talk button on every screen**,
Today (quests, status window, outfit card), the task feedback card, Day review,
Talk (voice or chat, with mode), Style (wardrobe, add a piece by photo, routines,
haircut, shopping list, progress photos), Plan (goals, milestones), and a small
Progress tab with screen time and music. **True dark by default, as black as possible**: the page and every card, list, button and tab bar are pure `#000000` (OLED pixels off); surfaces are separated by thin borders, not grey fills; only the selected item, the main button and meaningful colours light up. A soft light mode (parchment) follows the phone's setting, from the same palette tokens (the mobile rule), the Spatial look, rounded everywhere. Notifications at quest times.
Voice notes later.

**Web dashboard (laptop, localhost):** Vite + React + a chart library.

- **Overview**: level, stats radar, streaks, today.
- **Each area in depth**: trends and correlations (sleep vs mood vs gym; music vs
  focus; screen time vs day score).
- **Music** and **screen time** (phone and laptop).
- **Style**: the wardrobe, the most and least worn pieces, outfit ratings, and
  progress photos side by side (hair, skin) over months.
- **Agent work**: hours per project, what was built and learnt.
- **Plan history**: every version and why it changed; reviews and letters.
- **Records** of tasks, feedback, chats and plays, with search, sort and filters (the
  list rule).
- **AI costs.**

Spatial look.

**MCP server (`sarathi mcp`):** `profile_get`, `profile_set`, `plan_get`,
`plan_propose`, `plan_apply`, `day_build`, `tasks_list`, `feedback_list`,
`reviews_list`, `observations_query`, `music_summary`, `screen_time`,
`agent_work_summary`, `metrics_query`, `memory_add`, `memory_search`,
`stats_recompute`, `wardrobe_list`, `outfit_today`, `shopping_list`,
`appearance_get`.

**CLI:** `sarathi today`, `sarathi talk`, `sarathi review`, `sarathi plan`,
`sarathi run planner`, `sarathi sources` (each watcher's state).

## Repo

A pnpm workspace + Turborepo, like ekatva:

```
apps/daemon        Node/TS: core, ekatva registration, scheduler, OpenRouter, MCP, CLI
apps/popup         Vyom popup: hold to talk on the laptop
packages/speech    whisper.cpp + Kokoro/Piper wrappers (laptop)
apps/mobile        Expo app
apps/web           dashboard
packages/core      domain logic (pure, tested)
packages/db        Drizzle schema + migrations
packages/protocol  shared zod types for app.sarathi.*
packages/sources   watchers: mpris, claude-code, codex, sway, phone-usage
prompts/           the planner's and personas' prompts, versioned
```

The OpenRouter key lives in `~/.config/sarathi/openrouter.key` (asked for through
dvarapala, never pasted into chat), never in the repo. Tests and screenshots use a
made-up person, never the user's real data.

## Phases

0. **Design** (no code): mockups in `~/Documents/mockups/sarathi.html` (the phone's
   Today, the feedback card, the review, the status window; the dashboard), the
   schema, the name and the shloka. The user picks.
1. **Core + intake**: the repo, Postgres, the schema, the core, the MCP server and
   the CLI. The intake interview runs **in Claude Code over MCP** (a long
   conversation, saved as `profile_facts`, `visions` and `goals`), then the first plan.
   It's usable from the terminal alone.
2. **Watchers**: MPRIS music, Claude Code / Codex chats, sway screen time. They start
   collecting early, so the system has history when the loop starts.
3. **The daily loop + talking**: the scheduler, `day_build`, the phone app on ekatva
   (Today, Done or Skip, the feedback card, the day review), the OpenRouter voice,
   **hold-to-talk on the phone and the laptop** (whisper.cpp + local TTS), the nightly
   re-plan, phone screen time (the ekatva capability) and nāda mobile's plays. **This
   is the MVP**: live with it for 2 weeks.
4. **The style coach**: appearance intake with photos, the wardrobe by photo, today's
   outfit (weather + calendar), skin-care and grooming routines as quests, haircut
   suggestions, the shopping list.
5. **Dashboard**: overview, areas, music, screen time, agent work, style, plan
   history, records, costs.
6. **Depth**: the System layer (stats, XP, levels, quests), persona modes and voices,
   memory, weekly and monthly reviews, **live voice conversation** (with the ekatva
   streaming channel).
7. **More sources and depth**: the Vayu emit hooks for every tool, Health Connect,
   bank SMS, Discussions, books with Vāgdevī, the Kuṇḍalī, predictability and
   deviations, the gym with equipment and animations, food.
8. **Later**: life calendar modes (travel, sick, festival, crunch), the people map,
   real rewards tied to levels, an optional accountability partner, a monthly report
   card on Sārathi itself, the camera form check, the Vedic chart layer.
9. **Product**: its own server (EC2 + Postgres), HTTPS transport instead of ekatva,
   accounts, onboarding, the OpenRouter planner instead of Claude Code, and per-user
   consent and data export/delete (needed once other people use it).

## Open questions

- The name: Sārathi, or another?
- Morning and night times, and how many reminders a day is welcome.
- OpenRouter models: which ones, and a monthly budget cap?
- How hard should the warrior push: a firm message for a missed gym, or only
  encouragement?
- Voice: local voices only (free, fast), or a paid cloud voice for the best quality?
  And which hotkey on the laptop?
- Style: the monthly clothes budget, and which shops to link (Myntra, Ajio, Amazon)?
