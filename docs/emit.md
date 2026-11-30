# The emit socket: every Vayu tool is a source

Each Vayu tool tells Sārathi what happened, as it happens, over a local
socket. Nothing polls; when Sārathi isn't running, nothing breaks.

## The socket

- `$XDG_RUNTIME_DIR/sarathi/emit.sock` (else `$XDG_STATE_HOME/sarathi/run/emit.sock`;
  `$SARATHI_EMIT_SOCKET` overrides both). The folder is 0700 and the socket 0600:
  only the user can write to it.
- Newline-delimited JSON, one event a line, no answer:

  ```json
  {"source":"darshan","kind":"open","at":"2026-11-30T10:00:00+05:30","data":{"file":"notes.pdf","pages":12}}
  ```

| Field | Rule |
|---|---|
| `source` | the tool, lower case, `[a-z][a-z0-9_.-]{0,47}`. `agent`, `music` and `screen` are Sākṣī's own and refused. |
| `kind` | what happened, same rule (`open`, `play`, `mail_sent`…) |
| `at` | optional; ISO time or epoch seconds/ms; default now. Not over a day ahead, not over a year old. |
| `endAt` | optional, for things with a duration (or send `minutes` in data) |
| `data` | an object, at most 16 KB as JSON |

A line over 64 KB is dropped; a connection may send 1200 events a minute;
connections idle for a minute are closed. Good events are stored in batches
(500, or after 1 s) in `events`; bad lines are counted and dropped. See
`GET /api/emit/status` (received, stored, rejected, the last error, per source).

From a shell: `sarathi emit darshan open '{"file":"notes.pdf"}'`.

## The clients (copy one file into the tool)

| | File | Use |
|---|---|---|
| Python | `clients/emit.py` | `emit("darshan", "open", {"file": f})`; also a CLI: `python3 emit.py SOURCE KIND [JSON]` |
| Go | `clients/emit.go` (package `emit`) | `emit.Send("narada", "mail_sent", data)` or `emit.Go(…)` in the background |
| TypeScript | `clients/emit.ts` | `emit("vaikhari", "post", { site: "x" })`; events in one tick share a connection |

All three: standard library only, never throw or panic, wait at most
~250 ms (the TS one doesn't wait at all), return false/nothing when
Sārathi is off.

**Privacy:** send what Sārathi needs to understand the day (counts, titles,
who in general, durations), not message bodies or secrets. Never send
tokens, passwords or file contents.

## What each tool should send

| Tool | Language | source | kinds and data | Where to hook it |
|---|---|---|---|---|
| Vāgdevī | TS (phone) | `vagdevi` | `opened` {bookId, title, author}, `progress` {bookId, title, page, total}, `highlight` {bookId, title, text, note}, `finished` / `dropped` {bookId, title} | on the phone there is no socket: send through ekatva (see docs/vagdevi-integration.md); a laptop bridge re-emits. The books feature already folds `vagdevi` events in. |
| darshan | Python | `darshan` | `open` {file (name only), kind pdf/image/md, pages}, `close` {file, minutes} | when a view opens and closes (`view_open`, the popup's exit) |
| nāda | Python | `nada` | `play` {title, artist, album, seconds}, `skip` {title, artist, at_second} | the MPD idle loop. Optional: MPRIS already reaches Sākṣī's music watcher, so only send what MPRIS lacks (skips, queue source). |
| rāga | Python | `raga` | `watch` {title, channel, minutes} | when a YouTube video ends or is left |
| drishya | Go/Python | `drishya` | `watch` {title, minutes, finished} | on player exit |
| narada | Go | `narada` | `mail_sent`, `chat_sent`, `whatsapp_sent` {to_count, thread (id), space?}; `mail_received` {from_domain, count}; `meeting` {title, minutes} | in the send paths and the sync loop (counts only, never bodies). The Kuṇḍalī's 11th house reads the `*_sent` kinds. |
| vaikhari | TS/Python | `vaikhari` | `post` {site: x/linkedin, chars, has_image} | after a post is published |
| sangam | Go | `sangam` | `pr_reviewed` {pr, account}, `pr_merged` {pr}, `pr_commented` {pr} | after pr_review / pr_merge / pr_comment succeed |
| vesha | Python/Go | `vesha` | `switch` {profile} | when the profile changes (agent transcripts already come from Sākṣī) |
| sutradhar | TS | `sutradhar` | `visit` {domain, minutes} (domains only) | on tab focus changes in the daemon |
| akashvani | Python | `akashvani` | `notify` {app, urgency} (no text) | when a notification is shown |
| ekatva | TS | `ekatva` | `call` {direction, seconds}, `sms` {direction, bank: bool}, `phone_usage` {app, minutes} | in the daemon's event handlers (phone screen time may come over the phone bridge instead) |
| sway / swayidle | – | – | Sākṣī's screen watcher already does this | – |

Nothing is wired into the tools yet: each is a few lines at the places
above, done tool by tool (each tool's repo, its own review).

## Later

- Readers that backfill history from tools that keep state (narada's
  local copy, Vāgdevī's database) for the time before the hook existed.
