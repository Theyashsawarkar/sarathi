/**
 * Google sign-in and the Calendar API, with nothing but fetch.
 *
 * Sign-in is OAuth's installed-app flow: a loopback redirect on
 * 127.0.0.1 (a random port), PKCE (S256) and a state check. The OAuth client
 * (a "Desktop app" client from the Cloud console) is read at run time from
 * ~/.config/sarathi/google-client.json, or else narada's
 * ~/.config/narada/client.json, so one Google project serves both; it is
 * never copied into the repo. The token lives in
 * ~/.config/sarathi/google-token.json (0600).
 *
 * `google.fetch` is swapped for a fake in tests: nothing here talks to the
 * network on its own.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { consentUrl, type GoogleEvent } from "@sarathi/core";

export const SCOPES = ["https://www.googleapis.com/auth/calendar"];
export const API = "https://www.googleapis.com/calendar/v3";

/** The network, replaceable in tests. */
export const google: { fetch: typeof fetch } = {
  fetch: (input, init) => globalThis.fetch(input, init),
};

const configHome = () => process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
export const configDir = () => join(configHome(), "sarathi");
export const tokenPath = () => join(configDir(), "google-token.json");

/** Where the OAuth client is read from, in order. */
export function clientPaths(): string[] {
  return [
    process.env.SARATHI_GOOGLE_CLIENT,
    join(configDir(), "google-client.json"),
    join(configHome(), "narada", "client.json"),
  ].filter((p): p is string => !!p);
}

export interface Client {
  clientId: string;
  clientSecret: string;
  authUri: string;
  tokenUri: string;
  path: string;
}

/** The first OAuth client found, or null. */
export function loadClient(): Client | null {
  for (const path of clientPaths()) {
    if (!existsSync(path)) continue;
    try {
      const j = JSON.parse(readFileSync(path, "utf8")) as {
        installed?: Record<string, string>;
      };
      const c = j.installed;
      if (!c?.client_id || !c.client_secret) continue;
      return {
        clientId: c.client_id,
        clientSecret: c.client_secret,
        authUri: "https://accounts.google.com/o/oauth2/v2/auth",
        tokenUri: c.token_uri || "https://oauth2.googleapis.com/token",
        path,
      };
    } catch {}
  }
  return null;
}

export interface Token {
  access_token: string;
  refresh_token?: string;
  /** ms since the epoch */
  expires_at: number;
  scope?: string;
}

export function loadToken(): Token | null {
  try {
    return JSON.parse(readFileSync(tokenPath(), "utf8")) as Token;
  } catch {
    return null;
  }
}

function saveToken(t: Token): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  writeFileSync(tokenPath(), `${JSON.stringify(t, null, 1)}\n`, { mode: 0o600 });
  chmodSync(tokenPath(), 0o600);
}

export function forgetToken(): void {
  rmSync(tokenPath(), { force: true });
}

async function tokenCall(c: Client, body: Record<string, string>): Promise<Token> {
  const res = await google.fetch(c.tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...body }),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof j.access_token !== "string")
    throw new Error(
      `Google refused the token: ${String(j.error_description ?? j.error ?? res.status)}`,
    );
  return {
    access_token: j.access_token,
    ...(typeof j.refresh_token === "string" ? { refresh_token: j.refresh_token } : {}),
    expires_at: Date.now() + Number(j.expires_in ?? 3600) * 1000,
    ...(typeof j.scope === "string" ? { scope: j.scope } : {}),
  };
}

/** A fresh access token, refreshed a minute before it runs out. */
export async function accessToken(): Promise<string> {
  const t = loadToken();
  if (!t) throw new NotConnected("Google Calendar isn't connected: run `sarathi calendar connect`");
  if (t.expires_at - 60_000 > Date.now()) return t.access_token;
  const c = loadClient();
  if (!c) throw new NotConnected("no Google OAuth client found");
  if (!t.refresh_token)
    throw new NotConnected("the Google token can't be refreshed: connect again");
  const n = await tokenCall(c, { grant_type: "refresh_token", refresh_token: t.refresh_token });
  saveToken({ ...t, ...n, refresh_token: n.refresh_token ?? t.refresh_token });
  return n.access_token;
}

export class NotConnected extends Error {}
export class GoogleError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** One Calendar API call; JSON in and out. */
export async function gapi<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await accessToken();
  const res = await google.fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 204) return undefined as T;
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = j.error as { message?: string } | undefined;
    throw new GoogleError(res.status, `Google Calendar: ${err?.message ?? res.status}`);
  }
  return j as T;
}

export interface EventList {
  items?: GoogleEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

const b64url = (b: Buffer) => b.toString("base64url");

/** Opens a URL in the default browser (xdg-open), never a named browser. */
export function openUrl(url: string): void {
  try {
    const p = spawn("xdg-open", [url], { stdio: "ignore", detached: true });
    p.on("error", () => {});
    p.unref();
  } catch {}
}

/**
 * Starts a sign-in: listens on 127.0.0.1 (random port), gives the consent
 * URL, and resolves `done` once Google redirects back and the code is
 * exchanged (or after 10 minutes, with an error).
 */
export async function signIn(o: { open?: boolean; hint?: string } = {}): Promise<{
  url: string;
  done: Promise<Token>;
}> {
  const c = loadClient();
  if (!c)
    throw new Error(
      `no Google OAuth client: save a "Desktop app" client as ${join(configDir(), "google-client.json")}`,
    );
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(18));
  let finish: (r: { code?: string; error?: string }) => void = () => {};
  const got = new Promise<{ code?: string; error?: string }>((r) => {
    finish = r;
  });
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    const code = u.searchParams.get("code");
    const error = u.searchParams.get("error");
    if (!code && !error) {
      res.writeHead(404).end();
      return;
    }
    const good = u.searchParams.get("state") === state && !!code;
    res.writeHead(good ? 200 : 400, { "content-type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><meta charset="utf-8"><title>Sārathi</title><body style="font:16px system-ui;background:#111;color:#eee;display:grid;place-items:center;height:90vh"><div style="padding:24px 32px;border-radius:20px;background:#222">${
        good
          ? "Sārathi can see your calendar now. You can close this tab."
          : "That sign-in didn't work. Try `sarathi calendar connect` again."
      }</div></body>`,
    );
    finish(good ? { code: code! } : { error: error ?? "the state didn't match" });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const redirectUri = `http://127.0.0.1:${port}/`;
  const url = consentUrl({
    clientId: c.clientId,
    redirectUri,
    scopes: SCOPES,
    state,
    challenge,
    authUri: c.authUri,
    ...(o.hint ? { hint: o.hint } : {}),
  });
  if (o.open !== false) openUrl(url);
  const timer = setTimeout(
    () => finish({ error: "no answer from the browser in 10 minutes" }),
    600_000,
  );
  const done = got
    .then(async (r) => {
      if (!r.code) throw new Error(`sign-in failed: ${r.error}`);
      const t = await tokenCall(c, {
        grant_type: "authorization_code",
        code: r.code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      });
      saveToken(t);
      return t;
    })
    .finally(() => {
      clearTimeout(timer);
      server.close();
    });
  return { url, done };
}
