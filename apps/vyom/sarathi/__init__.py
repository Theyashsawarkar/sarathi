"""sarathi: talk to Sārathi from the laptop, a Vyom popup.

Hold the key and speak; let go and it answers, spoken and shown. It talks to
Sārathi's daemon (http://127.0.0.1:4317, `url` in [plugin.sarathi]) and never
hears or speaks itself: recording is pw-record (or arecord), playing is
pw-play (or aplay), and the daemon does the rest (/api/talk, streamed).

The press / hold flow (sway binds the key twice):
  bindsym --no-repeat $mod+t exec vyom sarathi listen     # key down
  bindsym --release   $mod+t exec vyom sarathi release    # key up
- `listen` opens the popup already recording (the clock starts at the key).
- `release` after a hold (>= HOLD_MS) sends what was said.
- `release` after a quick tap keeps listening, hands-free: the key again
  (or Enter) sends, Esc throws it away. So a tap works as well as a hold.
- If Super goes up before the letter, sway's release binding doesn't match
  (its modifiers changed): the popup has the keyboard by then and takes the
  key-up of the letter or of Super itself as the release.
- `listen` while it's speaking stops the voice and listens (barge-in).
- Nothing records for ever: MAX_S stops and sends.
"""
import base64
import json
import logging
import os
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request

from gi.repository import Gdk, GLib, Gtk, Pango
from vyom import Hint, ui
from vyom import Plugin as Base

# keybind: Vyom/sarathi | Enter | Start talking, or send what you said
# keybind: Vyom/sarathi | Esc | Stop listening without sending (again: close)
# keybind: Vyom/sarathi | r | Replay Sārathi's last answer

log = logging.getLogger("vyom.sarathi")

HOLD_MS = 350          # shorter than this is a tap: keep listening hands-free
MAX_S = 90             # stop and send by itself after this long
MIN_S = 0.4            # shorter clips aren't sent
MODES = {
    "sakha": ("Sakhā", "the friend"),
    "guru": ("Guru", "the elder"),
    "acharya": ("Ācārya", "the teacher"),
    "yoddha": ("Yoddhā", "the warrior"),
}
STATES = {             # what the orb says, and its colour (meaning only)
    "idle": ("Ready", "Hold the key, or Enter, and speak", "gray"),
    "listening": ("Listening", "Let go to send", "peach"),
    "hands-free": ("Listening", "Enter or the key again to send, Esc to drop it", "peach"),
    "hearing": ("Hearing you", "", "yellow"),
    "thinking": ("Thinking", "", "yellow"),
    "speaking": ("Speaking", "", "blue"),
    "done": ("", "Hold the key to answer", "green"),
    "error": ("Couldn't", "", "red"),
}


def recorder(path):
    """The command that records 16 kHz mono WAV to path, or None."""
    if shutil.which("pw-record"):
        return ["pw-record", "--rate", "16000", "--channels", "1", "--format", "s16", path]
    if shutil.which("arecord"):
        return ["arecord", "-q", "-f", "S16_LE", "-r", "16000", "-c", "1", path]
    return None


def player():
    return shutil.which("pw-play") or shutil.which("aplay")


class Player:
    """Plays files one after another in a thread; stop() cuts it off."""

    def __init__(self, on_idle):
        self.queue, self.proc, self.on_idle = [], None, on_idle
        self.lock = threading.Lock()
        self.thread = None
        self.gen = 0

    def push(self, path):
        with self.lock:
            self.queue.append(path)
            if self.thread is None or not self.thread.is_alive():
                self.thread = threading.Thread(target=self._run, args=(self.gen,), daemon=True)
                self.thread.start()

    def _run(self, gen):
        while True:
            with self.lock:
                if gen != self.gen or not self.queue:
                    break
                path = self.queue.pop(0)
            cmd = player()
            if not cmd:
                break
            try:
                self.proc = subprocess.Popen([cmd, path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                self.proc.wait()
            except OSError:
                break
        if gen == self.gen:
            GLib.idle_add(self.on_idle)

    def stop(self):
        with self.lock:
            self.gen += 1
            self.queue.clear()
        p = self.proc
        if p and p.poll() is None:
            p.terminate()

    def busy(self):
        return bool(self.queue) or (self.proc is not None and self.proc.poll() is None)


class Plugin(Base):
    name, title, icon, color = "sarathi", "Sārathi", "\U000f036c", "blue"
    layout = "card"
    width = 560
    modal = False
    hints = (Hint("Enter", "talk / send"), Hint("r", "replay"), Hint("Esc", "stop · close"))

    def __init__(self, vyom, conf):
        super().__init__(vyom, conf)
        self.url = ((conf or {}).get("url") or os.environ.get("SARATHI_URL") or "http://127.0.0.1:4317").rstrip("/")
        self.state = "idle"
        self.rec = None
        self.rec_path = None
        self.pressed_at = 0.0
        self.tick_id = 0
        self.turn = 0                 # each talk; late answers from an older one are dropped
        self.transcript = ""
        self.reply = ""
        self.mode = ""
        self.verse = None
        self.note = ""
        self.timing = ""
        self.parts = []               # the last answer's audio files (r replays them)
        self.tmp = tempfile.mkdtemp(prefix="sarathi-popup-", dir=os.environ.get("XDG_RUNTIME_DIR") or None)
        self.player = Player(self.spoken)
        self.card = None
        self.keyup = None
        self.closing = 0

    def available(self):
        if not recorder("/dev/null"):
            return False, "needs pw-record (pipewire) or arecord (alsa-utils)"
        return True, ""

    # ------------------------------------------------------------ opening
    def opened(self, args):
        super().opened(args)
        self.closing += 1          # a close just before this one doesn't count
        what = args[0] if args else ""
        if self.panel is not None and self.keyup is None:
            # The key-up that sway's release binding can miss (Super let go first).
            self.keyup = Gtk.EventControllerKey()
            self.keyup.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
            self.keyup.connect("key-released", self.on_key_up)
            self.panel.add_controller(self.keyup)
        if what == "listen":
            self.press()
        elif what == "release":
            GLib.idle_add(self.let_go)

    def build_card(self):
        if self.card is None:
            self.orb = Gtk.Box(halign=Gtk.Align.CENTER)
            self.state_title = ui.label("", "sr-state", xalign=0)
            self.state_sub = ui.label("", "sr-sub", xalign=0, wrap=True, wrap_mode=Pango.WrapMode.WORD_CHAR)
            self.mode_box = Gtk.Box()
            head = ui.hbox(self.orb, ui.vbox(self.state_title, self.state_sub, spacing=2), spacing=16, cls="sr-head")
            head.get_last_child().set_valign(Gtk.Align.CENTER)
            head.get_last_child().set_hexpand(True)
            self.mode_box.set_valign(Gtk.Align.CENTER)
            head.append(self.mode_box)
            self.you = ui.label("", "sr-you-text", xalign=0, wrap=True, wrap_mode=Pango.WrapMode.WORD_CHAR)
            self.you_box = ui.vbox(ui.label("You", "sr-who", xalign=0), self.you, spacing=4, cls="sr-you")
            self.answer = ui.label("", "sr-reply-text", xalign=0, wrap=True, wrap_mode=Pango.WrapMode.WORD_CHAR)
            self.answer.set_selectable(False)
            # wrapping labels ask for their whole text's width: cap it, so the card keeps its size
            for w, chars in ((self.you, 58), (self.answer, 52), (self.state_sub, 44)):
                w.set_width_chars(chars)
                w.set_max_width_chars(chars)
            self.who = ui.label("Sārathi", "sr-who", xalign=0)
            self.extra = Gtk.Box(spacing=6)
            self.reply_box = ui.vbox(ui.hbox(self.who, self.extra, spacing=8), self.answer, spacing=6, cls="sr-reply")
            self.foot = ui.label("", "sr-timing", xalign=0)
            self.card = ui.vbox(head, self.you_box, self.reply_box, self.foot, spacing=12, cls="card")
            self.card.add_css_class("sr-card")
        self.draw()
        return self.card

    def closed(self):
        # `vyom sarathi release` reopens the popup, and Vyom closes it first
        # (closed(), then opened()): only a close that stays closed stops things.
        self.closing += 1
        n = self.closing
        GLib.timeout_add(600, self.closed_for_real, n)

    def closed_for_real(self, n):
        if n == self.closing:
            self.cancel_recording()
            self.player.stop()
            if self.state in ("listening", "hands-free"):
                self.state = "idle"
        return False

    def parked(self):
        # out of sight: don't keep the mic open
        if self.state in ("listening", "hands-free"):
            self.cancel_recording()
            self.set_state("idle")

    # ------------------------------------------------------------ drawing
    def set_state(self, state, note=""):
        self.state, self.note = state, note
        self.draw()

    def draw(self):
        if self.card is None:
            return
        title, sub, color = STATES[self.state]
        if self.state == "done":
            title = "Answered"
        if self.state in ("listening", "hands-free"):
            secs = time.monotonic() - self.pressed_at
            title = f"Listening  {secs:0.0f} s"
        child = self.orb.get_first_child()
        if child is not None:
            self.orb.remove(child)
        glyph = {"idle": "\U000f036c", "listening": "\U000f036c", "hands-free": "\U000f036c", "hearing": "\U000f0b77",
                 "thinking": "\U000f0b77", "speaking": "\U000f057e", "done": "\U000f012c", "error": "\U000f0028"}[self.state]
        frac = 1.0 if self.state not in ("listening", "hands-free") else min(1.0, (time.monotonic() - self.pressed_at) / MAX_S)
        ring = ui.ring(frac if self.state != "idle" else 0, color if color != "gray" else "green", 58, 5,
                       ui.label(glyph, "glyph", "sr-orb-glyph", f"t-{color}"))
        self.orb.append(ring)
        self.state_title.set_label(title)
        for c in ("t-peach", "t-yellow", "t-blue", "t-green", "t-red"):
            self.state_title.remove_css_class(c)
        if color != "gray":
            self.state_title.add_css_class(f"t-{color}")
        self.state_sub.set_label(self.note or sub)
        child = self.mode_box.get_first_child()
        if child is not None:
            self.mode_box.remove(child)
        if self.mode in MODES:
            self.mode_box.append(ui.chip(MODES[self.mode][0], "blue"))
            self.mode_box.set_tooltip_text(f"Sārathi as {MODES[self.mode][1]}")
        self.you.set_label(self.transcript)
        self.you_box.set_visible(bool(self.transcript))
        self.answer.set_label(self.reply)
        self.reply_box.set_visible(bool(self.reply))
        child = self.extra.get_first_child()
        while child is not None:
            self.extra.remove(child)
            child = self.extra.get_first_child()
        if self.verse:
            self.extra.append(ui.chip(self.verse, "blue", "\U000f00ba"))
        self.foot.set_label(self.timing)
        self.foot.set_visible(bool(self.timing))

    def tick(self):
        if self.state not in ("listening", "hands-free"):
            self.tick_id = 0
            return False
        if time.monotonic() - self.pressed_at >= MAX_S:
            self.tick_id = 0
            self.send()
            return False
        self.draw()
        return True

    # ------------------------------------------------------------ the flow
    def press(self):
        """Key down (or Enter): listen. While already listening hands-free: send."""
        if self.state == "hands-free":
            self.send()
            return
        if self.state in ("listening",):
            return
        self.player.stop()          # barge-in: it stops talking when you start
        self.turn += 1
        self.rec_path = os.path.join(self.tmp, f"clip-{self.turn}.wav")
        cmd = recorder(self.rec_path)
        try:
            self.rec = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, TypeError) as e:
            self.set_state("error", f"can't record: {e}")
            return
        self.pressed_at = time.monotonic()
        self.transcript = self.reply = self.timing = ""
        self.verse = None
        self.set_state("listening")
        if not self.tick_id:
            self.tick_id = GLib.timeout_add(250, self.tick)

    def let_go(self):
        """Key up: after a hold, send; after a tap, keep listening hands-free."""
        if self.state != "listening":
            return False
        if (time.monotonic() - self.pressed_at) * 1000 < HOLD_MS:
            self.set_state("hands-free")
        else:
            self.send()
        return False

    def on_key_up(self, _ctl, keyval, _code, _state):
        name = Gdk.keyval_name(keyval) or ""
        if self.state == "listening" and name in ("t", "T", "Super_L", "Super_R", "Meta_L", "Meta_R"):
            self.let_go()

    def stop_recording(self):
        p, self.rec = self.rec, None
        if p and p.poll() is None:
            p.send_signal(signal.SIGTERM)   # TERM: SIGINT may arrive ignored (inherited); both recorders finish the file on TERM
            try:
                p.wait(timeout=2)
            except subprocess.TimeoutExpired:
                p.kill()

    def cancel_recording(self):
        self.stop_recording()
        if self.rec_path:
            try:
                os.unlink(self.rec_path)
            except OSError:
                pass

    def send(self):
        held = time.monotonic() - self.pressed_at
        self.stop_recording()
        path = self.rec_path
        log.info("send: held %.2f s, clip %s (%s bytes)", held, path,
                 os.path.getsize(path) if path and os.path.exists(path) else "none")
        if held < MIN_S or not path or not os.path.exists(path) or os.path.getsize(path) < 16000 * 2 * MIN_S:
            self.cancel_recording()
            self.set_state("idle", "That was too short: hold the key while you speak.")
            return
        with open(path, "rb") as f:
            audio = "data:audio/wav;base64," + base64.b64encode(f.read()).decode()
        os.unlink(path)
        self.set_state("hearing")
        self.ask({"audio": audio})

    def ask(self, body):
        turn = self.turn
        self.parts = []
        threading.Thread(target=self.talk, args=(turn, body), daemon=True).start()

    def talk(self, turn, body):
        """Worker thread: POST /api/talk (streamed); every event goes to the main loop."""
        req = urllib.request.Request(
            f"{self.url}/api/talk", method="POST",
            data=json.dumps({**body, "stream": True, "format": "wav"}).encode(),
            headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                for line in r:
                    line = line.strip()
                    if line:
                        GLib.idle_add(self.event, turn, json.loads(line))
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read()).get("error") or str(e)
            except ValueError:
                msg = str(e)
            GLib.idle_add(self.event, turn, {"type": "error", "error": msg})
        except (OSError, ValueError) as e:
            why = "Sārathi isn't running (systemctl --user start sarathi)" if isinstance(e, urllib.error.URLError) else str(e)
            GLib.idle_add(self.event, turn, {"type": "error", "error": why})

    def event(self, turn, ev):
        if turn != self.turn:
            return False
        kind = ev.get("type")
        if kind == "transcript":
            self.transcript = ev.get("transcript", "")
            self.set_state("thinking")
        elif kind == "reply":
            self.reply = ev.get("reply", "")
            self.mode = ev.get("mode", "")
            self.verse = ev.get("verse")
            self.set_state("speaking" if self.state != "done" else "done")
        elif kind == "audio":
            path = os.path.join(self.tmp, f"answer-{turn}-{ev.get('part', 0)}.wav")
            try:
                data = ev.get("audio", "").split(",", 1)[1]
                with open(path, "wb") as f:
                    f.write(base64.b64decode(data))
            except (IndexError, ValueError, OSError):
                return False
            self.parts.append(path)
            self.player.push(path)
            if self.state != "speaking":
                self.set_state("speaking")
        elif kind == "done":
            ms = ev.get("ms") or {}
            self.mode = ev.get("mode", self.mode)
            first = ms.get("firstAudio")
            self.timing = (f"heard in {ms.get('stt', 0) / 1000:.1f} s · thought {ms.get('chat', 0) / 1000:.1f} s"
                           + (f" · first word at {first / 1000:.1f} s" if first else ""))
            if not self.player.busy():
                self.set_state("done")
            else:
                self.draw()
        elif kind == "error":
            self.set_state("error", ev.get("error", "something went wrong"))
        return False

    def spoken(self):
        """The player ran out: the answer has been said."""
        if self.state == "speaking":
            self.set_state("done")
        return False

    def replay(self):
        if not self.parts:
            return
        self.player.stop()
        for p in self.parts:
            if os.path.exists(p):
                self.player.push(p)
        self.set_state("speaking")

    # ------------------------------------------------------------ keys
    def key(self, name, row, mods):
        if name in ("Return", "KP_Enter"):
            if self.state in ("listening", "hands-free"):
                self.send()
            elif self.state not in ("hearing", "thinking"):
                self.press()
                self.set_state("hands-free")
            return True
        if name == "Escape":
            if self.state in ("listening", "hands-free"):
                self.cancel_recording()
                self.set_state("idle", "Dropped: nothing was sent.")
                return True
            if self.player.busy():
                self.player.stop()
                self.set_state("done")
                return True
            return False          # Vyom closes the popup
        if name == "r" and not mods:
            self.replay()
            return True
        return False
