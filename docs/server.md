# Sārathi as a server (phase 9)

On the laptop Sārathi listens on 127.0.0.1 only and trusts the local Host
header. The **server mode** (`SARATHI_SERVER=1`) is for running it elsewhere
(an EC2 instance) for a phone that reaches it over HTTPS instead of ekatva:

- Every `/api/*` call needs `Authorization: Bearer <token>`. Make one with
  `sarathi token create "phone"` (shown once; only its hash is stored),
  list with `sarathi token list`, revoke with `sarathi token revoke <prefix>`.
- The daemon listens on `SARATHI_HOST` (default 127.0.0.1); put an HTTPS
  proxy in front (`deploy/compose.yml` uses Caddy, which gets the
  certificate itself). Never expose port 4317 without the proxy.
- The watchers are off (`SARATHI_WATCH=off`): they belong to the laptop.
  The laptop can still send events to the server through the emit clients.
- Models: the server has no Claude Code login, so set an OpenAI-compatible
  provider (OpenRouter) for every job in `~/.config/sarathi/models.json`
  inside the `config` volume, with the key file next to it.

## Deploy (not done automatically: it costs money and is public)

```sh
cp deploy/.env.example deploy/.env   # SARATHI_DB_PASSWORD, SARATHI_DOMAIN
docker compose -f deploy/compose.yml up -d --build
docker compose -f deploy/compose.yml exec sarathi node apps/daemon/dist/cli.js token create phone
```

## What's still single-user

The store serves one user (the first row of `users`); tokens already carry
a user id. Serving several people needs the store scoped per request
(`new Store(db, now, userId)`) and per-user consent screens. Until then the
server mode is for one person on their own server.

## Your data

- `sarathi export > me.json`: every row about you, as JSON (also `GET /api/export`).
- `sarathi forget-everything`: deletes every row about you, after a last
  backup and a typed confirmation. CLI only, so no page can do it by accident.
- Backups: `pg_dump` every night at 03:30 (setting `backupAt`) into
  `~/.local/share/sarathi/backups`, kept 14 days; `sarathi backup` runs one
  now. With `~/.config/sarathi/restic.env` (RESTIC_REPOSITORY,
  RESTIC_PASSWORD and the bucket's keys) each backup is also copied offsite,
  encrypted, by restic.
