"""Sārathi's emit client for Python (one file, standard library only).

Copy it into a tool. Fire and forget: it never raises, waits at most a
fraction of a second, and does nothing when Sārathi isn't running.

    from emit import emit
    emit("darshan", "open", {"file": "notes.pdf", "pages": 12})

From a shell:  python3 emit.py darshan open '{"file": "notes.pdf"}'

The socket is $SARATHI_EMIT_SOCKET, else $XDG_RUNTIME_DIR/sarathi/emit.sock.
See docs/emit.md in the Sārathi repo for what each tool should send.
"""

import json
import os
import socket
import sys
from datetime import datetime, timezone

TIMEOUT = 0.25  # seconds: never hold the caller longer


def emit_socket() -> str:
    if os.environ.get("SARATHI_EMIT_SOCKET"):
        return os.environ["SARATHI_EMIT_SOCKET"]
    run = os.environ.get("XDG_RUNTIME_DIR")
    if run:
        return os.path.join(run, "sarathi", "emit.sock")
    state = os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state")
    return os.path.join(state, "sarathi", "run", "emit.sock")


def _iso(t):
    if t is None:
        return datetime.now(timezone.utc).isoformat()
    if isinstance(t, datetime):
        return (t if t.tzinfo else t.astimezone()).isoformat()
    return t


def emit_many(events) -> bool:
    """Sends events ({source, kind, data, at?, end_at?}); True if they were handed over."""
    try:
        lines = []
        for e in events:
            ev = {"source": e["source"], "kind": e["kind"], "at": _iso(e.get("at")), "data": e.get("data") or {}}
            if e.get("end_at"):
                ev["endAt"] = _iso(e["end_at"])
            lines.append(json.dumps(ev, default=str, ensure_ascii=False))
        if not lines:
            return True
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            s.settimeout(TIMEOUT)
            s.connect(emit_socket())
            s.sendall(("\n".join(lines) + "\n").encode("utf-8"))
        finally:
            s.close()
        return True
    except Exception:
        return False  # Sārathi is off, or anything else: the tool carries on


def emit(source: str, kind: str, data=None, at=None, end_at=None) -> bool:
    """Sends one event (fire and forget)."""
    return emit_many([{"source": source, "kind": kind, "data": data, "at": at, "end_at": end_at}])


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("usage: emit.py SOURCE KIND [JSON]", file=sys.stderr)
        sys.exit(2)
    try:
        payload = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
    except ValueError:
        print("the data isn't JSON", file=sys.stderr)
        sys.exit(2)
    sys.exit(0 if emit(sys.argv[1], sys.argv[2], payload) else 1)
