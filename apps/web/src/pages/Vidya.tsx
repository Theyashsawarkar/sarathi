/**
 * Vidyā: what you know and what you read. The skill map (level from real
 * work, freshness, last used), the learning paths, the books from Vāgdevī
 * and Sārathi's suggestions, and their highlights.
 */
import { useState } from "react";
import { post } from "../api";
import { cap, dayLabel, when } from "../format";
import {
  Bar,
  by,
  Card,
  Empty,
  ErrorNote,
  ListStatus,
  ListTools,
  PageHead,
  Select,
  type SortOption,
  useAction,
  useGet,
  useList,
} from "../ui";

interface Evidence {
  kind: string;
  at: string;
  text?: string;
  hours?: number;
  correct?: boolean;
  note?: string;
}
interface Skill {
  id: number;
  name: string;
  area: string;
  level: number;
  lastUsed: string | null;
  freshness: "fresh" | "fading" | "outdated";
  note: string | null;
  confirmed: boolean;
  nextQuizAt: string | null;
  evidence: Evidence[];
  quizzes: number;
}
interface Step {
  title: string;
  kind: "read" | "build" | "practise";
  done: boolean;
  karmaId?: number;
  day?: string;
}
interface Path {
  id: number;
  title: string;
  why: string | null;
  steps: Step[];
  status: string;
  createdAt: string;
}
interface Book {
  id: number;
  title: string;
  author: string | null;
  status: "suggested" | "reading" | "finished" | "dropped" | "shelf";
  pages: number | null;
  progress: number | null;
  why: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  highlights: number;
}
interface Highlight {
  id: number;
  text: string;
  note: string | null;
  at: string;
  bookId: number;
  title: string;
  author: string | null;
}
interface Pace {
  today: string;
  perDay: Record<string, number>;
  pace: number;
  target: number;
}

const SKILL_SORTS: SortOption<Skill>[] = [
  { id: "level", label: "Level, highest", server: "level" },
  { id: "level-asc", label: "Level, lowest", server: "level-asc" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "used", label: "Last used, recent", server: "used" },
  { id: "used-asc", label: "Last used, longest ago", server: "used-asc" },
  { id: "freshness", label: "Freshness", server: "freshness" },
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
];

const FRESHNESS = [
  { id: "", label: "All" },
  { id: "fresh", label: "Fresh" },
  { id: "fading", label: "Fading" },
  { id: "outdated", label: "Outdated" },
];

const PATH_SORTS: SortOption<Path>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "newest", client: by<Path>((p) => p.createdAt) },
  { id: "name", label: "Name A–Z", server: "newest", client: by<Path>((p) => p.title) },
  { id: "name-desc", label: "Name Z–A", server: "newest", client: by<Path>((p) => p.title, -1) },
  {
    id: "left",
    label: "Most steps left",
    server: "newest",
    client: by<Path>((p) => p.steps.filter((s) => !s.done).length, -1),
  },
];

const BOOK_SORTS: SortOption<Book>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Title A–Z", server: "name" },
  { id: "name-desc", label: "Title Z–A", server: "name-desc" },
  { id: "author", label: "Author A–Z", server: "author" },
  { id: "progress", label: "Most read", server: "progress" },
  { id: "finished", label: "Finished, recent", server: "finished" },
];

const BOOK_STATUSES = [
  { id: "", label: "All" },
  { id: "reading", label: "Reading" },
  { id: "finished", label: "Finished" },
  { id: "suggested", label: "Suggested" },
  { id: "shelf", label: "On the shelf" },
  { id: "dropped", label: "Dropped" },
];

const HL_SORTS: SortOption<Highlight>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Book A–Z", server: "name" },
  { id: "name-desc", label: "Book Z–A", server: "name-desc" },
];

/** Colour only where it means something: fading waits, outdated is a warning. */
const freshTone = (f: Skill["freshness"]) =>
  f === "fresh" ? "done" : f === "fading" ? "wait" : "bad";
const bookTone = (s: Book["status"]) =>
  s === "finished"
    ? "done"
    : s === "reading"
      ? "wait"
      : s === "suggested"
        ? "peach"
        : s === "dropped"
          ? "bad"
          : "";

export function Vidya() {
  return (
    <>
      <PageHead title="Vidyā" sub="what you know, and what you read" />
      <div className="grid vidya">
        <div className="stack">
          <Skills />
          <Paths />
        </div>
        <div className="stack">
          <Books />
          <Highlights />
        </div>
      </div>
    </>
  );
}

function Skills() {
  const [fresh, setFresh] = useState("");
  const list = useList<Skill>("/api/skills", SKILL_SORTS, { freshness: fresh || undefined });
  const [open, setOpen] = useState<number | null>(null);
  const rows = list.rows;
  return (
    <Card
      title="Skill map"
      aside={<span className="xs faint">level from real work, confirmed in Saṃvāda</span>}
    >
      <ListTools
        list={list}
        sorts={SKILL_SORTS}
        placeholder="Search skills: name, area, what changed"
      >
        <Select label="Freshness" value={fresh} options={FRESHNESS} onChange={setFresh} />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {rows && (
        <ListStatus
          n={rows.length}
          noun="skill"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={!!fresh}
          empty="No skills yet. Each night Sārathi reads the day's agent chats and finds what you really used."
        />
      )}
      {rows && rows.length > 0 && (
        <div className="table-scroll">
          <table className="vtable">
            <thead>
              <tr>
                <th>Skill</th>
                <th>Level</th>
                <th>Freshness</th>
                <th>Last used</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <SkillRow
                  key={s.id}
                  s={s}
                  open={open === s.id}
                  onToggle={() => setOpen(open === s.id ? null : s.id)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function SkillRow(props: { s: Skill; open: boolean; onToggle: () => void }) {
  const s = props.s;
  return (
    <>
      <tr className="v-row" onClick={props.onToggle}>
        <td>
          <button type="button" className="v-link" aria-expanded={props.open}>
            {s.name}
          </button>
          {!s.confirmed && <span className="xs faint"> · not confirmed</span>}
        </td>
        <td className="v-level">
          <Bar value={s.level} max={5} />
          <span className="xs num">{s.level.toFixed(1)}</span>
        </td>
        <td>
          <span className={`chip ${freshTone(s.freshness)}`}>{s.freshness}</span>
        </td>
        <td className="nowrap dim">{s.lastUsed ? dayLabel(s.lastUsed) : "never"}</td>
      </tr>
      {(props.open || s.note) && (
        <tr className="v-detail">
          <td colSpan={4}>
            {s.note && <div className="note bad v-note">{s.note}</div>}
            {props.open && (
              <>
                {s.nextQuizAt && s.freshness !== "fresh" && (
                  <div className="xs faint">
                    Next refresh question in Saṃvāda: {dayLabel(s.nextQuizAt)}
                  </div>
                )}
                <ul className="v-evidence">
                  {[...s.evidence].reverse().map((e, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: evidence has no id
                    <li key={i}>
                      <span className="xs faint nowrap">
                        {dayLabel(e.at)} · {e.kind}
                        {e.hours ? ` · ${e.hours} h` : ""}
                      </span>{" "}
                      {e.kind === "quiz" ? (
                        <span className={e.correct ? "done" : "bad"}>
                          {e.correct ? "answered right" : "missed it"}
                        </span>
                      ) : (
                        (e.text ?? e.note ?? "")
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function Paths() {
  const [tick, setTick] = useState(0);
  const list = useList<Path>("/api/learning-paths", PATH_SORTS, {}, tick);
  const act = useAction();
  const rows = list.rows;
  const mark = (p: Path, i: number, done: boolean) =>
    act.run(async () => {
      await post(`/api/learning-paths/${p.id}/step`, { step: i, done });
      setTick((t) => t + 1);
    });
  return (
    <Card title="Learning paths">
      <ListTools list={list} sorts={PATH_SORTS} placeholder="Search paths and their steps" />
      {(list.error || act.error) && (
        <ErrorNote onRetry={list.reload}>{list.error ?? act.error}</ErrorNote>
      )}
      {rows && (
        <ListStatus
          n={rows.length}
          noun="path"
          searched={list.searched}
          sortLabel={list.sort.label}
          empty="No learning paths yet. Sārathi makes one from your career goal; each step becomes karma."
        />
      )}
      {rows?.map((p) => {
        const done = p.steps.filter((s) => s.done).length;
        return (
          <div key={p.id} className="v-path">
            <div className="row between">
              <strong>{p.title}</strong>
              <span className={`chip ${p.status === "done" ? "done" : ""}`}>
                {done}/{p.steps.length}
              </span>
            </div>
            {p.why && <div className="small dim">{p.why}</div>}
            <Bar
              value={done}
              max={p.steps.length}
              tone={p.status === "done" ? "done" : undefined}
            />
            <ol className="v-steps">
              {p.steps.map((s, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: steps have no id; their order is fixed
                <li key={`${i}-${s.title}`}>
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={s.done}
                      disabled={act.busy}
                      onChange={(e) => mark(p, i, e.target.checked)}
                    />
                    <span className={s.done ? "faint" : ""}>{s.title}</span>
                    <span className="xs faint">{s.kind}</span>
                    {s.karmaId && !s.done && (
                      <span className="chip wait xs">karma {s.day ? dayLabel(s.day) : ""}</span>
                    )}
                  </label>
                </li>
              ))}
            </ol>
          </div>
        );
      })}
    </Card>
  );
}

function Books() {
  const [status, setStatus] = useState("");
  const [tick, setTick] = useState(0);
  const list = useList<Book>("/api/books", BOOK_SORTS, { status: status || undefined }, tick);
  const pace = useGet<Pace>("/api/books/pace", tick);
  const sync = useAction();
  const rows = list.rows;
  const doSync = () =>
    sync.run(async () => {
      const r = await post<{ phone: string }>("/api/books/sync");
      setTick((t) => t + 1);
      if (r.phone !== "ok") throw new Error(r.phone);
    });
  return (
    <Card
      title="Books"
      aside={
        <button type="button" className="pill small" onClick={doSync} disabled={sync.busy}>
          {sync.busy ? "Asking Vāgdevī…" : "Sync from Vāgdevī"}
        </button>
      }
    >
      {pace.data && (
        <div className="v-pace">
          <div className="row between">
            <span className="small">
              {pace.data.pace} pages a day{" "}
              <span className="faint">over two weeks, aim {pace.data.target}</span>
            </span>
            <span className={`xs ${pace.data.pace >= pace.data.target ? "done" : "wait"}`}>
              {pace.data.pace >= pace.data.target ? "on pace" : "below the aim"}
            </span>
          </div>
          <Bar
            value={pace.data.pace}
            max={pace.data.target}
            tone={pace.data.pace >= pace.data.target ? "done" : "wait"}
          />
        </div>
      )}
      {sync.error && <ErrorNote onRetry={doSync}>{sync.error}</ErrorNote>}
      <ListTools list={list} sorts={BOOK_SORTS} placeholder="Search books: title, author, why">
        <Select label="Status" value={status} options={BOOK_STATUSES} onChange={setStatus} />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {rows && (
        <ListStatus
          n={rows.length}
          noun="book"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={!!status}
          empty="No books yet. Link Vāgdevī with ekatva on the phone, then sync."
        />
      )}
      <ul className="v-books">
        {rows?.map((b) => (
          <li key={b.id} className="v-book">
            <div className="row between">
              <div>
                <div className="v-title">{b.title}</div>
                {b.author && <div className="xs faint">{b.author}</div>}
              </div>
              <span className={`chip ${bookTone(b.status)}`}>
                {b.status === "suggested"
                  ? "Sārathi suggests"
                  : b.status === "shelf"
                    ? "on the shelf"
                    : b.status}
              </span>
            </div>
            {b.status === "suggested" && b.why && <div className="small dim">{b.why}</div>}
            {(b.status === "reading" || b.status === "finished") && b.progress != null && (
              <div className="row v-prog">
                <Bar
                  value={b.progress}
                  max={1}
                  tone={b.status === "finished" ? "done" : undefined}
                />
                <span className="xs faint num nowrap">
                  {Math.round(b.progress * 100)}%{b.pages ? ` of ${b.pages} p` : ""}
                </span>
              </div>
            )}
            <div className="xs faint">
              {b.finishedAt
                ? `finished ${when(b.finishedAt)}`
                : b.startedAt
                  ? `started ${when(b.startedAt)}`
                  : `added ${when(b.createdAt)}`}
              {b.highlights ? ` · ${b.highlights} highlight${b.highlights === 1 ? "" : "s"}` : ""}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Highlights() {
  const list = useList<Highlight>("/api/highlights", HL_SORTS);
  const rows = list.rows;
  return (
    <Card title="Highlights">
      <ListTools list={list} sorts={HL_SORTS} placeholder="Search highlights, notes, books" />
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {rows && (
        <ListStatus
          n={rows.length}
          noun="highlight"
          searched={list.searched}
          sortLabel={list.sort.label}
          empty="No highlights yet. What you mark in Vāgdevī shows here, and Sārathi brings it up in book talks."
        />
      )}
      {rows?.map((h) => (
        <figure key={h.id} className="v-hl">
          <blockquote>{h.text}</blockquote>
          {h.note && <div className="small dim">{h.note}</div>}
          <figcaption className="xs faint">
            {cap(h.title)}
            {h.author ? ` · ${h.author}` : ""} · {when(h.at)}
          </figcaption>
        </figure>
      ))}
    </Card>
  );
}
