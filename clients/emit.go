// Package emit is Sārathi's emit client for Go (one file, standard library only).
//
// Copy it into a tool. Fire and forget: it never panics, waits at most a
// fraction of a second, and does nothing when Sārathi isn't running.
//
//	emit.Send("narada", "mail_sent", map[string]any{"to": 1, "thread": id})
//	emit.Go("nada", "play", data) // in the background, returns at once
//
// The socket is $SARATHI_EMIT_SOCKET, else $XDG_RUNTIME_DIR/sarathi/emit.sock.
// See docs/emit.md in the Sārathi repo for what each tool should send.
package emit

import (
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"time"
)

// Timeout is the longest Send waits, connecting and writing together.
var Timeout = 250 * time.Millisecond

// Event is one thing that happened.
type Event struct {
	Source string         `json:"source"`
	Kind   string         `json:"kind"`
	At     time.Time      `json:"at"`
	EndAt  *time.Time     `json:"endAt,omitempty"`
	Data   map[string]any `json:"data"`
}

// Socket is where Sārathi listens.
func Socket() string {
	if p := os.Getenv("SARATHI_EMIT_SOCKET"); p != "" {
		return p
	}
	if d := os.Getenv("XDG_RUNTIME_DIR"); d != "" {
		return filepath.Join(d, "sarathi", "emit.sock")
	}
	state := os.Getenv("XDG_STATE_HOME")
	if state == "" {
		home, _ := os.UserHomeDir()
		state = filepath.Join(home, ".local", "state")
	}
	return filepath.Join(state, "sarathi", "run", "emit.sock")
}

// SendEvents hands events to Sārathi; false when it isn't there (never an error to handle).
func SendEvents(events ...Event) (ok bool) {
	defer func() {
		if recover() != nil {
			ok = false
		}
	}()
	var body []byte
	for _, e := range events {
		if e.At.IsZero() {
			e.At = time.Now()
		}
		if e.Data == nil {
			e.Data = map[string]any{}
		}
		b, err := json.Marshal(e)
		if err != nil {
			continue
		}
		body = append(append(body, b...), '\n')
	}
	if len(body) == 0 {
		return true
	}
	c, err := net.DialTimeout("unix", Socket(), Timeout)
	if err != nil {
		return false
	}
	defer c.Close()
	_ = c.SetWriteDeadline(time.Now().Add(Timeout))
	_, err = c.Write(body)
	return err == nil
}

// Send sends one event, now.
func Send(source, kind string, data map[string]any) bool {
	return SendEvents(Event{Source: source, Kind: kind, At: time.Now(), Data: data})
}

// Go sends one event in the background and returns at once.
func Go(source, kind string, data map[string]any) {
	e := Event{Source: source, Kind: kind, At: time.Now(), Data: data}
	go SendEvents(e)
}
