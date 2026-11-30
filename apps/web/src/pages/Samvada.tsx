/** Saṃvāda: the one conversation with Sārathi. */
import { MODES } from "@sarathi/core";
import {
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type ChatAction, type ChatResult, get, kindly, type Message, post } from "../api";
import { shortDay, when } from "../format";
import { ErrorNote, VerseById } from "../ui";

const PAGE = 60;

const ACTION_LABEL: Record<string, string> = {
  add_expense: "expense logged",
  complete_karma: "karma done",
  skip_karma: "karma skipped",
  add_karma: "karma added",
  answer_deviation: "answer saved",
  review: "Sandhyā noted",
};

export function Samvada() {
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [more, setMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);

  const load = useCallback(async () => {
    try {
      const m = await get<Message[]>(`/api/messages?limit=${PAGE}`);
      setMsgs(m);
      setMore(m.length >= PAGE);
      setLoadError(null);
    } catch (e) {
      setLoadError(kindly(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const earlier = async () => {
    if (!msgs?.length) return;
    const el = scroller.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    try {
      const m = await get<Message[]>(`/api/messages?limit=${PAGE}&before=${msgs[0]!.id}`);
      stick.current = false;
      setMsgs([...m, ...msgs]);
      setMore(m.length >= PAGE);
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - before;
      });
    } catch (e) {
      setLoadError(kindly(e));
    }
  };

  // Keep the newest message in view when it arrives (runs on each new message).
  // biome-ignore lint/correctness/useExhaustiveDependencies: msgs and pending are the triggers
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs, pending]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const t = text.trim();
    if (!t || pending) return;
    setPending(t);
    setText("");
    setSendError(null);
    stick.current = true;
    try {
      await post<ChatResult>("/api/chat", { text: t });
    } catch (err) {
      setSendError(kindly(err));
    }
    // The daemon keeps the user's words even when the model failed: show what it has.
    await load();
    setPending(null);
    input.current?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="chat">
      <header className="chat-head">
        <h1>Saṃvāda</h1>
        <span className="dim small">the conversation with your charioteer</span>
      </header>
      <div
        className="chat-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="chat-col">
          {loadError && <ErrorNote onRetry={load}>{loadError}</ErrorNote>}
          {more && (
            <button type="button" className="pill small ghost earlier" onClick={earlier}>
              Show earlier
            </button>
          )}
          {msgs && msgs.length === 0 && !pending && (
            <div className="chat-empty">
              <p>Nothing said yet.</p>
              <p className="dim small">
                Tell Sārathi about your day, what you spent, or what is in your way. It listens,
                learns what matters, and answers.
              </p>
            </div>
          )}
          {msgs?.map((m, i) => (
            <Bubble
              key={m.id}
              m={m}
              showDay={i === 0 || localDay(m.createdAt) !== localDay(msgs[i - 1]!.createdAt)}
            />
          ))}
          {pending && (
            <>
              {!msgs?.some(
                (m) =>
                  m.role === "user" &&
                  m.content === pending &&
                  Date.now() - Date.parse(m.createdAt) < 120_000,
              ) && (
                <div className="msg me">
                  <div className="bub">{pending}</div>
                </div>
              )}
              <div className="msg it thinking" aria-live="polite">
                <span className="dots" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
                Sārathi is thinking
              </div>
            </>
          )}
          {sendError && !pending && (
            <div className="note bad soft" role="alert">
              <span>{sendError}</span>
            </div>
          )}
        </div>
      </div>
      <form className="composer" onSubmit={send}>
        <textarea
          ref={input}
          rows={1}
          value={text}
          maxLength={8000}
          placeholder={pending ? "Sārathi is thinking…" : "Speak to Sārathi"}
          aria-label="Message to Sārathi"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
        />
        <button
          type="submit"
          className="send"
          disabled={!text.trim() || !!pending}
          aria-label="Send"
        >
          ↑
        </button>
      </form>
      <div className="xs faint composer-hint">Enter sends · Shift+Enter for a new line</div>
    </div>
  );
}

function Bubble(props: { m: Message; showDay: boolean }) {
  const { m } = props;
  const day = props.showDay ? (
    <div className="chat-day xs faint">{shortDay(localDay(m.createdAt))}</div>
  ) : null;
  if (m.role === "system")
    return (
      <>
        {day}
        <div className="msg sys xs faint">{m.content}</div>
      </>
    );
  if (m.role === "user")
    return (
      <>
        {day}
        <div className="msg me">
          <div className="bub">{m.content}</div>
          <div className="meta xs faint">{when(m.createdAt)}</div>
        </div>
      </>
    );
  const mode = m.mode && m.mode in MODES ? MODES[m.mode as keyof typeof MODES].split(":")[0] : null;
  const chips = chipsOf(m);
  return (
    <>
      {day}
      <div className="msg it">
        <div className="bub kr-bub">{m.content}</div>
        {typeof m.meta.verse === "string" && <VerseById id={m.meta.verse} />}
        <div className="meta xs faint">
          {when(m.createdAt)}
          {mode ? ` · ${mode}` : ""}
          {chips.map((c) => (
            <span key={c.text} className={`chip ${c.tone ?? ""}`} title={c.title}>
              {c.text}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}

/** The local calendar day of a timestamp, YYYY-MM-DD. */
function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function chipsOf(m: Message): { text: string; tone?: string; title?: string }[] {
  const out: { text: string; tone?: string; title?: string }[] = [];
  const acts = Array.isArray(m.meta.actions) ? (m.meta.actions as ChatAction[]) : [];
  for (const a of acts) {
    const label = ACTION_LABEL[a.type] ?? a.type.replace(/_/g, " ");
    out.push(
      a.ok
        ? { text: label, tone: "done" }
        : { text: `${label}: failed`, tone: "bad", ...(a.error ? { title: a.error } : {}) },
    );
  }
  if (typeof m.meta.learnt === "number" && m.meta.learnt > 0)
    out.push({ text: `learnt ${m.meta.learnt} ${m.meta.learnt === 1 ? "thing" : "things"}` });
  if (typeof m.meta.plan === "number")
    out.push({
      text: `plan v${m.meta.plan}${typeof m.meta.day === "string" ? ` for ${shortDay(m.meta.day)}` : ""}`,
    });
  return out;
}
