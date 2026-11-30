/** The gym API's shapes (apps/daemon/src/features/gym; docs/gym-api.md). */
import type { Karma } from "../api";

export interface Exercise {
  slug: string;
  name: string;
  pattern: string;
  animation: string | null;
  muscles: string[];
  equipment: string[];
  compound: boolean;
  timed: boolean;
  aka: string[];
  setup: string;
  procedure: string[];
  breathing: string;
  mistakes: string[];
  easier: string | null;
  harder: string | null;
  cues: string[];
  tempo: string | null;
  fits: boolean | null;
}

export interface EquipmentKind {
  slug: string;
  name: string;
  group: string;
  minKg?: number;
  maxKg?: number;
  stepKg?: number;
}

export interface Catalog {
  equipment: EquipmentKind[];
  muscles: string[];
  patterns: string[];
  motions: string[];
}

export interface PlaceEquipment {
  id?: number;
  slug: string;
  name: string;
  minKg: number | null;
  maxKg: number | null;
  stepKg: number | null;
  note: string | null;
}

export interface Place {
  id: number;
  name: string;
  kind: "gym" | "home" | "travel";
  isDefault: boolean;
  createdAt: string;
  equipment: PlaceEquipment[];
}

export interface PlannedSet {
  reps: number | null;
  seconds?: number | null;
  kg: number | null;
  rpe: number | null;
  restS: number;
}

export interface PlannedEx {
  slug: string;
  name: string;
  group: string | null;
  tempo: string | null;
  range: [number, number] | null;
  note: string | null;
  why: string | null;
  timed: boolean;
  compound: boolean;
  cues: string[];
  animation: string | null;
  muscles: string[];
  day: string;
  sets: PlannedSet[];
}

export interface SetDone {
  id: number;
  workoutId: number;
  slug: string;
  idx: number;
  plannedReps: number | null;
  reps: number | null;
  plannedKg: number | null;
  kg: number | null;
  seconds: number | null;
  rpe: number | null;
  plannedRestS: number | null;
  actualRestS: number | null;
  adjustments: { kind: string; at: string }[];
  doneAt: string;
}

export interface NextSet {
  slug: string;
  name: string;
  idx: number;
  of: number;
  group: string | null;
  set: PlannedSet;
}

export interface Rest {
  setId: number;
  restS: number;
  startedAt: string;
  endsAt: string;
}

export interface Workout {
  id: number;
  day: string;
  karmaId: number | null;
  programmeId: number | null;
  placeId: number | null;
  planned: PlannedEx[];
  startedAt: string | null;
  endedAt: string | null;
  feel: number | null;
  note: string | null;
  sets: SetDone[];
  next: NextSet | null;
  rest: Rest | null;
}

export interface GymToday {
  day: string;
  karma: Karma | null;
  scheduled: boolean;
  programme: {
    id: number;
    name: string;
    goal: string;
    week: number;
    deload: boolean;
    askInjuries: boolean;
  } | null;
  dayName: string | null;
  place: { id: number; name: string } | null;
  readiness: { level: "low" | "normal" | "good"; sleepH: number | null; energy: number | null };
  session: PlannedEx[];
  workout: Workout | null;
}

export interface LogResult {
  set: SetDone;
  rest: Rest | null;
  next: NextSet | null;
  why: string | null;
  learnt: string | null;
}

export interface ProgrammeExercise {
  slug: string;
  sets: number;
  reps?: string | number | [number, number] | null;
  seconds?: number | null;
  kg?: number | null;
  rpe?: number | null;
  restS?: number | null;
  tempo?: string | null;
  group?: string | null;
  note?: string | null;
}

export interface Programme {
  id: number;
  goal: string;
  active: boolean;
  createdAt: string;
  week: number;
  deload: boolean;
  nextDay: number;
  body: {
    name: string;
    deloadEvery?: number | null;
    notes?: string | null;
    progression?: string | null;
    daysPerWeek: number;
    minutes: number;
    placeId: number | null;
    dropped: string[];
    askInjuries: boolean;
    days: { name: string; focus?: string | null; exercises: ProgrammeExercise[] }[];
  };
}

export interface ProgrammeRow {
  id: number;
  goal: string;
  name: string;
  active: boolean;
  days: string[];
  createdAt: string;
}

export interface HistoryRow {
  id: number;
  day: string;
  name: string;
  exercises: string[];
  sets: number;
  volumeKg: number;
  top: { name: string; kg: number | null; reps: number | null } | null;
  minutes: number | null;
  feel: number | null;
  note: string | null;
  finished: boolean;
  createdAt: string;
}

export interface Stats {
  weeks: number;
  volume: { week: string; kg: number; sets: number }[];
  tops: {
    slug: string;
    name: string;
    points: { day: string; kg: number; reps: number; e1rm: number }[];
  }[];
}

export interface Analysis {
  sets: number;
  workouts: number;
  restEffect: {
    short: { n: number; repsLost: number };
    normal: { n: number; repsLost: number };
  };
  restsLonger: { slug: string; name: string; n: number; share: number; extraS: number }[];
  fatigue: { sessions: number; avgDrop: number | null };
  learnt: { slug: string; name: string; restS: number; note: string }[];
  badSleep: { extraRestS: number | null; otherExtraRestS: number | null; sets: number };
}

export const clock = (s: number) => {
  const v = Math.max(0, Math.round(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
};

export const label = (slug: string) => slug.replace(/-/g, " ");
