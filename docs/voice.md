# Sārathi's voice

Hold to talk, on the laptop and (through ekatva) the phone. Everything is
local by default: whisper.cpp hears, Saṃvāda answers (the model layer's
`chat` job), Piper speaks. Both sides can be swapped for a cloud API in
`~/.config/sarathi/voice.json` without touching code.

## The pipeline

```
clip (data URL) ─► saved in ~/.local/share/sarathi/audio ─► ffmpeg: 16 kHz mono WAV
  ─► speech to text (resident whisper-server) ─► Saṃvāda (saves both messages)
  ─► text to speech in the reply's mode (resident Piper, sentence by sentence)
  ─► both messages' meta get their audio paths (and the STT engine, timings)
```

- `POST /api/talk` `{ audio | text, mode?, format?: "wav"|"ogg", speak?, stream? }` →
  `{ transcript, reply, mode, verse, actions, audio, ms: { stt, chat, tts, total, firstAudio } }`.
  With `stream: true` the answer is NDJSON, one event per line as soon as it's
  ready: `transcript`, `reply`, `audio` (one per sentence: the first plays while
  the rest is made), `done` (or `error`). `format: "ogg"` (Opus, ~20× smaller)
  is for the phone, whose ekatva bodies are capped at 1 MB.
- `POST /api/speak` `{ text, mode }` → `{ audio, voice, lang, ms }`.
- `POST /api/voice/parse` `{ kind: "feedback" | "review" | "expenses", text | audio }` →
  `{ transcript, fields }`: "gym was good, legs dead, 4 out of 5" →
  `{ rating: 4, effort: 5, note }`. Model job `parse` (falls back to `chat`);
  fields that don't fit the shape are dropped, never guessed.
- `GET /api/voice/status`: which engines are installed and resident, the
  record/play tools, the median latencies of the last talks.
- MCP `sarathi_speak { text, mode? }`: says something aloud on the laptop.
- CLI: `sarathi talk` (Enter starts, Enter sends; `--text` to type, `--mode`,
  `--quiet`), `sarathi voice status`, `sarathi voice say <text> -m yoddha`.

The engines stay resident in the daemon (`warm: true`): a whisper-server
with its model loaded (~200 MB with base) and one Piper process with its
voices (~250 MB). They start with the daemon, so the first talk is as fast
as the rest, and stop with it.

## voice.json

Missing means the defaults. A section that changes `kind` stands alone; one
with the same kind is merged over the defaults, mode by mode.

```json
{
  "stt": { "kind": "whisper-cpp", "model": "~/.local/share/sarathi/whisper/ggml-small-q5_1.bin", "language": "auto" },
  "tts": { "voices": { "yoddha": { "en": { "model": "en_US-l2arctic-medium", "speaker": 19, "length": 0.85 } } } },
  "warm": true, "maxSeconds": 120
}
```

A cloud fallback, any OpenAI-style API (key in a 0600 file, never the repo):

```json
{
  "stt": { "kind": "openai", "baseUrl": "https://api.groq.com/openai/v1", "keyFile": "~/.config/sarathi/stt.key", "model": "whisper-large-v3-turbo" },
  "tts": { "kind": "kokoro", "baseUrl": "http://127.0.0.1:8880/v1", "model": "kokoro",
           "voices": { "sakha": { "en": { "voice": "hm_omega" } } } }
}
```

`kokoro` is the same `/audio/speech` API as `openai` (Kokoro-FastAPI serves it).

### The voices (Piper, per mode)

| Mode | English | Hindi (replies in Devanagari) |
|---|---|---|
| sakha (friend) | L2-ARCTIC speaker RRBI (Hindi-speaking reader), a little quicker | hi_IN rohan |
| guru (elder) | L2-ARCTIC speaker ASI, steady | hi_IN pratham |
| acharya (teacher) | Kusal, slow and calm | hi_IN pratham, slower |
| yoddha (warrior) | L2-ARCTIC ASI, quick and firm | hi_IN rohan, quicker |

There is no en_IN Piper voice; the L2-ARCTIC readers and Kusal are the
closest to Indian English. Diacritics come off Latin words before speaking
(the English voices spell "Mahābāho" out) and verse ids aren't read aloud.
Kusal is the clearest of them: in the round trip below whisper heard it word
for word, while the L2-ARCTIC voices lose a word or two ("Gym" → "Team").

## Latency on this laptop (i5-7200U, HD 620, measured 2026-11-30)

| Step | Measured |
|---|---|
| Speech to text, whisper base q5_1, Vulkan, resident, 7–9 s clip | 3.2–4.5 s |
| same, CPU only | 8–11 s |
| same, small q5_1 on Vulkan (better Hindi) | 13–16 s |
| large-v3-turbo | far too slow here (not kept) |
| Saṃvāda (Gemini, the `chat` job) | 5–8 s |
| Piper, warm, an 8 s answer | 0.3–0.7 s (first sentence ~0.15 s) |
| From the request to the first audio | 8.6–11 s |

The 2.5 s target isn't reachable with local speech to text on this
hardware: the encoder alone is ~1.5 s on the iGPU even for a short clip, and
the chat model's answer takes seconds of its own. What gets close:
a hosted STT (`"kind": "openai"`, e.g. Groq's whisper-large-v3-turbo, well
under a second) and a faster model for the `chat` job (a flash/lite model);
Piper is already fast enough. base writes Hindi in Urdu script (the chat
model still reads it; the saved transcript looks wrong); small writes
Devanagari but is 4× slower.

## The laptop popup (Vyom)

`apps/vyom` is a Vyom plugin (`~/.local/share/vyom/plugins/sarathi` links to
it). Sway binds Super+t twice:

```
bindsym --no-repeat $mod+t exec $vyom sarathi listen     # key down: open, recording
bindsym --release   $mod+t exec $vyom sarathi release    # key up: send
```

- Held ≥ 350 ms then let go: sends. A quick tap: keeps listening
  hands-free; the key again or Enter sends, Esc drops it.
- Super let go before T: sway's release binding no longer matches (its
  modifiers changed), so the popup, which has the keyboard by then, takes
  the key-up of T or of Super itself.
- Vyom reopens the panel for `release` (closed() then opened()); the popup
  only stops recording on a close that lasts 0.6 s.
- `listen` while it's speaking stops the voice and listens (barge-in).
  Recording stops by itself at 90 s; hiding the popup drops the clip.
- Recording is pw-record (or arecord), stopped with SIGTERM; playing is
  pw-play (or aplay). The popup only talks HTTP to the daemon
  (`url` in `[plugin.sarathi]`, or `SARATHI_URL`).

## Live conversation (phase 6): what ekatva needs

Hold-to-talk fits ekatva's request/response calls (a clip up to ~1 MB; Ogg
answers). A live, call-like conversation needs a **streaming channel** in
ekatva:

1. **A duplex stream per call**: `app.sarathi.live` opens a channel that
   carries binary frames both ways until either side closes it, over the
   existing end-to-end encrypted link (not one call per chunk; no 1 MB cap).
2. **Up: 20 ms Opus frames** from the phone's mic (16 kHz mono, ~2 KB/s),
   with sequence numbers; the laptop decodes and feeds a voice-activity
   detector (Silero VAD or WebRTC VAD) to find the end of each turn
   (~500 ms of silence).
3. **Down: events + audio frames**: `partial` transcripts while speaking
   (whisper.cpp's stream mode, or a hosted streaming STT), `transcript` at
   the end of a turn, `reply` text, then Opus frames of the reply, sentence
   by sentence (the `stream` events of `/api/talk` already have this shape).
4. **Barge-in**: when the phone's VAD hears the user while the reply plays,
   it stops playback at once and sends `interrupt`; the laptop cancels the
   rest of the synthesis and notes in the reply's meta how much was heard.
5. **Back-pressure and loss**: a small jitter buffer on the phone; dropped
   frames are skipped, not retransmitted; the stream closes after 30 s of
   silence or when the screen locks.
6. **Latency budget** (to feel like a call): end of speech → first reply
   audio under ~1.5 s, which on this laptop means a hosted STT and a fast
   chat model; local whisper is fine for hold-to-talk, too slow for live.

The daemon side would be `/api/talk/stream` (a WebSocket on 127.0.0.1)
that ekatva's channel bridges to; nothing of it is built yet.
