# Gym API (Vyāyāma)

The daemon's gym endpoints, for the phone app and anything else. Base:
`http://127.0.0.1:4317` (on the phone, through the ekatva bridge). Writes are
JSON (`content-type: application/json`). Errors: `400 {error, issues?}` for bad
input, `404 {error}` for a missing row, `500 {error}` otherwise (e.g. no model).

Code: `apps/daemon/src/features/gym.ts` (routes, MCP, actions, CLI) and
`features/gym/service.ts` (shapes). Pure logic: `packages/core/src/gym.ts`.

## Library

`GET /api/gym/catalog` → `{ equipment: EquipmentKind[], muscles: string[], patterns: string[], motions: string[] }`
- `EquipmentKind`: `{ slug, name, group, minKg?, maxKg?, stepKg? }` (usual ranges; weighted kinds have `stepKg`)

`GET /api/gym/exercises?q=&sort=&muscle=&equipment=&pattern=&place=&fits=1` → `Exercise[]`
- `q`: case-insensitive, words in any order, over name, slug, other names (`aka`), muscles, equipment names, pattern
- `sort`: `name` (default), `name-desc`, `pattern`, `muscle`, `equipment`, `compound`, `fits`; ties by slug
- `pattern` also matches the animation id (`squat`, `hinge`…); `place` + `fits=1` keeps what that place can do

`GET /api/gym/exercises/:slug` → `Exercise`

```ts
Exercise = {
  slug, name, pattern /* push|pull|legs|core|mobility|cardio */, animation /* motion id */,
  muscles: string[] /* main first */, equipment: string[] /* all needed */,
  compound: boolean, timed: boolean /* seconds, not reps */, aka: string[],
  setup: string, procedure: string[], breathing: string, mistakes: string[],
  easier: string | null, harder: string | null, cues: string[], tempo: string | null /* "3-1-1-0" */,
  fits: boolean | null /* with ?place= */
}
```

## Places and equipment

`GET /api/gym/places?q=&sort=` → `Place[]` (sort: `default` (default first), `newest`, `oldest`, `name`, `name-desc`, `equipment`)
`POST /api/gym/places` `{ name, kind?: "gym"|"home"|"travel", isDefault?, equipment?: EquipmentInput[] }` → `Place` (the first place is the default)
`PATCH /api/gym/places/:id` (any of the same; `equipment` replaces the whole list) → `Place`
`DELETE /api/gym/places/:id` → `{ deleted }`
`POST /api/gym/places/propose` `{ photo: "data:image/jpeg;base64,…" }` → `{ photo: path, proposed: PlaceEquipment[] }`
— a vision model lists what it sees (catalog slugs only); nothing is saved: the user ticks and PATCHes.

```ts
EquipmentInput = { slug, minKg?, maxKg?, stepKg?, note? }   // unknown slugs are dropped
Place = { id, name, kind, isDefault, createdAt, equipment: PlaceEquipment[] }
PlaceEquipment = { id?, slug, name, minKg, maxKg, stepKg, note }
```
Bodyweight and a mat are always available.

## Programme

`GET /api/gym/programme` → `{ programme: Programme | null }` (the active one)
`POST /api/gym/programme` `{ goal: "strength"|"muscle"|"endurance"|"general", daysPerWeek?: 1–6, minutes?: 15–150, placeId?, notes? }` → `Programme`
— built by the model (job `programme`) from goals, facts, known injuries and the place's equipment; checked with zod; exercises the place can't do are dropped and listed. Replaces the active programme.
`GET /api/gym/programmes?q=&sort=` → `{ id, goal, name, active, days: string[], createdAt }[]` (sort: `newest`, `oldest`, `name`, `name-desc`, `goal`)
`POST /api/gym/programmes/:id/activate` → `Programme`

```ts
Programme = {
  id, goal, active, createdAt, week /* since it began */, deload: boolean /* this week */, nextDay /* index */,
  body: { name, deloadEvery, notes, progression, daysPerWeek, minutes, placeId, dropped: string[],
          askInjuries: boolean /* none known: ask the user */,
          days: [{ name, focus, exercises: [{ slug, sets, reps /* "8-12" | 5 */, seconds, kg, rpe, restS, tempo, group /* "A": superset/circuit */, note }] }] }
}
```

## Today and logging

`GET /api/gym/today?day=YYYY-MM-DD` →
```ts
{
  day, karma: Karma | null /* today's gym karma (title/detail says gym, workout…) */, scheduled: boolean,
  programme: { id, name, goal, week, deload, askInjuries } | null,
  dayName, place: { id, name } | null,
  readiness: { level: "low"|"normal"|"good", sleepH: number|null, energy: number|null },
  session: PlannedEx[],          // the workout's saved plan once started, else today's preview
  workout: Workout | null
}
PlannedEx = { slug, name, group, tempo, range: [lo, hi] | null, note, why /* progression note */,
              timed, compound, cues, animation, muscles, day,
              sets: { reps, seconds, kg, rpe, restS }[] }
Workout = { id, day, karmaId, programmeId, placeId, planned: PlannedEx[], startedAt, endedAt, feel, note,
            sets: SetDone[], next: NextSet | null, rest: Rest | null /* the rest running now */ }
SetDone = { id, workoutId, slug, idx, plannedReps, reps, plannedKg, kg, seconds, rpe,
            plannedRestS /* rest after it */, actualRestS, adjustments: { kind: "+15"|"-15"|"skip", at }[], doneAt }
NextSet = { slug, name, idx, of, group, set: { reps, seconds, kg, rpe, restS } }
Rest = { setId, restS, startedAt, endsAt }   // ISO times; endsAt already has +15/−15/skip applied
```

`POST /api/gym/start` `{ karmaId?, placeId? }` → `Workout` (optional: logging a set starts it)

`POST /api/gym/sets` →
```ts
// body
{ workoutId?, exercise /* slug or a name: "bench press" */, idx?, reps?, kg?, seconds?, rpe?,
  plannedReps?, plannedKg?, plannedRestS?, restBeforeS? /* the rest taken before this set, from the timer */ }
// answer
{ set: SetDone, rest: Rest | null /* null after the last set */, next: NextSet | null,
  why: string | null /* "That set was 3 reps short: 57.5 kg next." */, learnt: string | null }
```
Without `restBeforeS` the daemon estimates the previous rest from the clock (gap minus the set's own time).
The rest after the set comes from the goal, the lift, this set's RPE, today's readiness and learnt rest;
15 s inside a superset round. It is also pushed to the phone (see below).

`POST /api/gym/sets/:id/rest` `{ kind: "+15" | "-15" | "skip" }` → `{ set, rest, next }` (pushed to the phone too)

`POST /api/gym/finish` `{ workoutId?, feel?: 1–5, note? }` → `{ workout, completed }`
— ends the workout and completes the day's gym karma (mood = feel, effort from the average RPE, a summary note).

## History and analysis

`GET /api/gym/workouts/:id` → `Workout`
`GET /api/gym/history?q=&sort=&limit=` → `{ id, day, name, exercises: string[], sets, volumeKg, top: { name, kg, reps } | null, minutes, feel, note, finished, createdAt }[]`
(sort: `newest`, `oldest`, `name`, `name-desc`, `volume`, `feel`; q over name, exercises, note, day)
`GET /api/gym/stats?weeks=12` → `{ weeks, volume: { week /* Monday */, kg, sets }[], tops: { slug, name, points: { day, kg, reps, e1rm }[] }[] }`
`GET /api/gym/analysis` →
```ts
{ sets, workouts,
  restEffect: { short: { n, repsLost }, normal: { n, repsLost } },   // reps lost on the next set
  restsLonger: { slug, name, n, share, extraS }[],
  fatigue: { sessions, avgDrop },
  learnt: { slug, name, restS, note /* "You add 30 s on 80% of Back squat sets, so its rest is now 2:30." */ }[],
  badSleep: { extraRestS, otherExtraRestS, sets } }
```

## Phone push

`toPhone("rest", data)` after each set and each adjustment:
`{ setId, restS, startedAt, endsAt, next: NextSet | null, why?, workoutId }`; after finishing:
`{ endsAt: null, done: true, workoutId }`. The phone shows the countdown (and the Android
notification with −15/+15/Skip, which call `POST /api/gym/sets/:id/rest`), vibrating and
sounding at 10 s and 0.

## Also

- MCP: `sarathi_gym_today`, `sarathi_gym_log_set`, `sarathi_gym_finish`, `sarathi_gym_exercises`,
  `sarathi_gym_places`, `sarathi_gym_build_programme`, `sarathi_gym_analysis`.
- Saṃvāda actions: `log_set` `{ exercise, reps?, kg?, seconds?, rpe? }`, `finish_workout` `{ feel?, note? }`.
- CLI: `sarathi gym today`, `sarathi gym log "bench press" 8 60 --rpe 8`, `sarathi gym finish --feel 4`.
- The planner's context names the next session and asks for a karma titled `Gym: <day>` in area `body`.
