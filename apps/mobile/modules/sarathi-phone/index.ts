/**
 * Sārathi's Android side (android/…/SarathiPhoneModule.kt), typed: screen
 * time (UsageStats), Health Connect, the Glance widgets' data and their
 * queued taps, the rest timer and plain notifications. Null where the build
 * doesn't have it (Expo Go, tests): callers keep working without it.
 */
import { requireOptionalNativeModule } from "expo";

export interface UsageAppRow {
  package: string;
  label: string;
  minutes: number;
  opens: number;
  first: number | null;
  last: number | null;
  night: number;
}
export interface UsageDayRow {
  day: string;
  start: number;
  unlocks: number;
  firstUnlock: number | null;
  lastUse: number | null;
  apps: UsageAppRow[];
  sessions: { package: string; label: string; start: number; end: number }[];
}
export interface HealthRow {
  kind: "steps" | "sleep" | "heart_rate" | "resting_heart_rate" | "weight";
  at: number;
  end: number | null;
  value: number;
  origin: string | null;
}
export interface RestState {
  running: boolean;
  endsAt: number;
  total: number;
  label: string;
  next: string;
}
export type HealthStatus = "available" | "not-installed" | "update" | "unsupported";

export interface SarathiPhone {
  /** Today for the widgets (WidgetData as JSON); they redraw at once. */
  setWidgetData(json: string): Promise<void>;
  /** The widget taps not yet sent (JSON WidgetAction[]); taking them clears the queue. */
  takeWidgetActions(): string;
  /** Hourly sync (WorkManager) wakes the headless task "SarathiSync". */
  scheduleSync(): void;

  usageAccess(): boolean;
  openUsageAccess(): void;
  /** The app's App info page (for "Allow restricted settings"). */
  openAppInfo(): void;
  /** Days from `from` (ms) to now, each split at local midnight; bedtime "HH:MM" marks night use. */
  readUsage(from: number, bedtime: string): string;

  healthStatus(): HealthStatus;
  healthGranted(): Promise<string[]>;
  requestHealth(): Promise<string[]>;
  openHealthInstall(): void;
  readHealth(from: number): Promise<string>;

  startRest(seconds: number, label: string, next: string): void;
  adjustRest(deltaSeconds: number): void;
  stopRest(): void;
  restState(): RestState;

  notify(tag: string, title: string, body: string): void;
  canNotify(): boolean;

  addListener(
    event: "onWidgetAction" | "onRest",
    cb: (e: { json?: string }) => void,
  ): { remove(): void };
}

export const native = requireOptionalNativeModule<SarathiPhone>("SarathiPhone");
