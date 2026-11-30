# Sārathi: notes for agents

A life system (the user's "charioteer"). The plan for everything is PLAN.md;
phases 1 and 2 are built. pnpm + Turborepo, TypeScript.

- `packages/core`: pure logic (puṇya, levels, tapas, money, search/sort). Tested.
- `packages/protocol`: zod inputs and shared view types.
- `packages/models`: the provider-agnostic model layer. Nothing else names a
  provider or a model; jobs map to targets in `~/.config/sarathi/models.json`.
- `packages/sources`: Sākṣī, the watchers (music, agent chats, sway screen
  time). Event-driven only; parsers and sessionizers are pure and tested with
  fake streams (never against the live desktop).
- `packages/db`: Drizzle schema; after a schema change run
  `pnpm --filter @sarathi/db generate` (never hand-edit old migrations).
- `apps/daemon`: Store (every query), brain (chat and planner), HTTP API
  (127.0.0.1:4317, local Host only, JSON writes), MCP (pranali socket or
  `sarathi mcp --stdio`), scheduler, CLI.
- `apps/web`: the dashboard (Vite + React), served by the daemon.
- `prompts/`: the persona, planner and intake prompts.

Rules:
- **Scripture is never generated.** Verses come only from the `verses` table
  (imported from a published edition, with the source); the model may only
  name an id, and the daemon checks it exists.
- Tests use the `sarathi_test` database (never `sarathi`) and made-up people.
- Every list has search (case-insensitive, words in any order) and sort.
- Phone app: true dark + parchment light; Spatial look; every corner rounded.
- No secrets in the repo: the DB password and API keys live in ~/.config/sarathi.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` pass; a CHANGELOG entry for each change.
