/**
 * How the phone reaches its laptop half. Today that's ekatva (encrypted,
 * from any network, approved once); for the product later only this file
 * changes (HTTPS to a server), so everything else talks to `Transport`.
 */
import { connectEkatva, type EkatvaLink, type Status } from "@ekatva/connect";
import { useSyncExternalStore } from "react";

export interface Transport {
  /** "up" when calls can go through now. */
  up(): boolean;
  call(rpc: string, input: unknown, files?: string[]): Promise<unknown>;
  onUp(cb: () => void): () => void;
}

const MANIFEST = {
  id: "sarathi",
  name: "Sārathi",
  version: "1",
  methods: [],
  events: [
    { name: "today", why: "Today's karma, puṇya and money as they change", log: false },
    { name: "nudge", why: "Reminders at karma times", log: false },
    { name: "rest", why: "Start or change the gym rest timer from the laptop", log: false },
  ],
};

let link: EkatvaLink | null = null;
let snapshot: { status: Status; why: string | null } = { status: "connecting", why: null };
const subs = new Set<() => void>();
const ups = new Set<() => void>();
const eventSubs = new Map<string, Set<(data: unknown) => void>>();

/** The one link to ekatva, made the first time it's needed. */
export function ekatva(): EkatvaLink {
  if (link) return link;
  link = connectEkatva(MANIFEST);
  snapshot = { status: link.status(), why: link.why() };
  link.onStatus((status, why) => {
    const was = snapshot.status;
    snapshot = { status, why };
    for (const f of subs) f();
    if (status === "allowed" && was !== "allowed") for (const f of ups) f();
  });
  for (const e of MANIFEST.events)
    link.onEvent(e.name, (data) => {
      for (const f of eventSubs.get(e.name) ?? []) f(data);
    });
  return link;
}

/** The laptop's events: "today", "nudge", "rest". */
export function onLaptop(
  name: "today" | "nudge" | "rest",
  cb: (data: unknown) => void,
): () => void {
  ekatva();
  const set = eventSubs.get(name) ?? new Set();
  set.add(cb);
  eventSubs.set(name, set);
  return () => set.delete(cb);
}

export const transport: Transport = {
  up: () => ekatva().status() === "allowed",
  call: (rpc, input, files) => ekatva().call(rpc, input, files?.length ? { files } : undefined),
  onUp(cb) {
    ekatva();
    ups.add(cb);
    return () => ups.delete(cb);
  },
};

/** Waits up to `ms` for the link (the headless task starts cold). */
export function whenUp(ms: number): Promise<boolean> {
  if (transport.up()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      off();
      resolve(false);
    }, ms);
    const off = transport.onUp(() => {
      clearTimeout(t);
      off();
      resolve(true);
    });
  });
}

export function useLink() {
  return useSyncExternalStore(
    (f) => {
      ekatva();
      subs.add(f);
      return () => subs.delete(f);
    },
    () => snapshot,
  );
}

/** What each status means, for Settings. */
export const SAYS: Record<Status, string> = {
  "not-installed": "Install ekatva to reach your laptop",
  connecting: "Connecting to ekatva…",
  waiting: "Open ekatva once (it unlocks with your fingerprint)",
  unlinked: "Not linked yet",
  pending: "ekatva is asking you: tap its notification",
  allowed: "Linked with your laptop",
  denied: "You didn't allow it: remove Sārathi in ekatva's Settings, Apps, then link again",
  refused: "ekatva refused this copy of Sārathi",
  disconnected: "ekatva stopped; it comes back by itself",
};
