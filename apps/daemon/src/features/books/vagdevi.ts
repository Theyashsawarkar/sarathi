/**
 * Calling Vāgdevī (the phone's book reader) through ekatva. The phone
 * feature owns Sārathi's ekatva connection ("sarathi"): when it's up, it
 * hands its `call` here with `setPhoneCaller`, and calls to phone:vagdevi go
 * through it (a route the user allows once in Darpaṇa). Until then, the
 * ekatva CLI makes the call (`ekatva apps call phone:vagdevi …`).
 */
import { spawn } from "node:child_process";

export type PhoneCaller = (c: { to: string; method: string; input?: unknown }) => Promise<unknown>;

let caller: PhoneCaller | null = null;

/** phone.ts: `setPhoneCaller((c) => app.call(c))` once its connectApp is made. */
export function setPhoneCaller(fn: PhoneCaller | null): void {
  caller = fn;
}

/** For tests: replace the CLI fallback. */
let cli: (method: string, input: unknown) => Promise<unknown> = (method, input) =>
  new Promise((resolve, reject) => {
    const args = ["apps", "call", "phone:vagdevi", method];
    if (input !== undefined) args.push(JSON.stringify(input));
    let out = "";
    let err = "";
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn("ekatva", args, { stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      return reject(e);
    }
    const t = setTimeout(() => p.kill(), 30_000);
    p.stdout?.on("data", (d) => (out += d));
    p.stderr?.on("data", (d) => (err += d));
    p.on("error", (e) => {
      clearTimeout(t);
      reject(new Error(`ekatva isn't installed: ${e.message}`));
    });
    p.on("close", (code) => {
      clearTimeout(t);
      if (code !== 0)
        return reject(new Error(err.trim().split("\n")[0] || `ekatva exited ${code}`));
      try {
        resolve(out.trim() ? JSON.parse(out) : null);
      } catch {
        reject(new Error("ekatva's answer wasn't JSON"));
      }
    });
  });

export function setCliForTests(fn: typeof cli): void {
  cli = fn;
}

export async function callVagdevi(method: string, input?: unknown): Promise<unknown> {
  if (caller)
    return caller({ to: "phone:vagdevi", method, ...(input !== undefined ? { input } : {}) });
  return cli(method, input);
}

/** Whether an error means Vāgdevī doesn't have this method yet (an older Vāgdevī). */
export const notYet = (e: unknown) =>
  /doesn't answer|unknown method|not in the manifest|no such method/i.test(String(e));
