/** Darśana: seeing what you'll become. Every picture here is imagined, and says so. */
import { useState } from "react";
import { patch, post } from "../api";
import { cap, when } from "../format";
import {
  Card,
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
import type { Piece } from "./Rupa";

interface Img {
  id: number;
  kind: string;
  label: "imagined";
  prompt: string;
  model: string;
  costUsd: number | null;
  kept: boolean;
  url: string;
  data: {
    weeks?: number;
    numbers?: { fromKg?: number; toKg?: number; changeKg?: number; perWeekKg?: number };
    style?: string;
    view?: string;
    tellBarber?: string;
    pieces?: string[];
  };
  createdAt: string;
}
interface PhotoV {
  id: number;
  kind: string;
  url: string;
  takenAt: string;
}
interface Compare {
  before: PhotoV | null;
  imagined: Img | null;
  now: PhotoV | null;
}
interface ShopRow {
  id: number;
  item: string;
  bought: boolean;
}

const SORTS: SortOption<Img>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "cost", label: "Cost, high to low", server: "cost" },
];
const KINDS = [
  { id: "", label: "All" },
  { id: "future", label: "Future self" },
  { id: "try-on", label: "Try-on" },
  { id: "haircut", label: "Haircut" },
  { id: "beard", label: "Beard" },
];

/** The label every imagined picture carries. */
function Imagined() {
  return <span className="imagined-tag">imagined</span>;
}

function caption(i: Img): string {
  if (i.kind === "future")
    return `${i.data.weeks ?? "?"} weeks on${i.data.numbers?.toKg ? ` · about ${i.data.numbers.toKg} kg` : ""}`;
  if (i.kind === "try-on") return (i.data.pieces ?? []).join(" + ") || "try-on";
  return `${cap(i.data.style ?? i.kind)}${i.data.view ? ` · ${i.data.view}` : ""}`;
}

export function Darsana() {
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const cmp = useGet<Compare>("/api/darsana/compare", tick);
  const spent = useGet<{ images: number; usd: number }>("/api/darsana/spent", tick);
  return (
    <>
      <PageHead title="Darśana" sub="seeing what you'll become">
        {spent.data && spent.data.images > 0 && (
          <span className="pill">
            {spent.data.images} imagined · ${spent.data.usd.toFixed(2)}
          </span>
        )}
      </PageHead>
      <div className="note soft xs">
        Every picture on this page is <b>imagined</b> by an image model from your own photos: never
        a real photo. Your photos go only to that model. The future self is drawn from your plan's
        real numbers at a healthy pace.
      </div>
      {cmp.error && !cmp.data && <ErrorNote onRetry={cmp.reload}>{cmp.error}</ErrorNote>}
      {cmp.data && <ThenImaginedNow c={cmp.data} />}
      <div className="grid rupa">
        <Make onMade={refresh} />
        <Gallery tick={tick} onChange={refresh} />
      </div>
    </>
  );
}

function ThenImaginedNow(props: { c: Compare }) {
  const { before, imagined, now } = props.c;
  const cell = (title: string, src: string | null, note: string, im = false) => (
    <figure className="tin-cell">
      <div className="tin-img">
        {src ? (
          <img src={src} alt={`${title}${im ? " (imagined)" : ""}`} />
        ) : (
          <span className="faint xs">{note}</span>
        )}
        {im && src && <Imagined />}
      </div>
      <figcaption className="small">
        {title}
        {im && imagined ? <span className="faint"> · {caption(imagined)}</span> : null}
      </figcaption>
    </figure>
  );
  return (
    <Card title="Then · imagined · now">
      <div className="tin">
        {cell("Then (day 0)", before?.url ?? null, "Add a full-body photo in Rūpa")}
        {cell("Imagined", imagined?.url ?? null, "Make a future self below", true)}
        {cell("Now", now?.url ?? null, "Add a progress photo in Rūpa")}
      </div>
    </Card>
  );
}

function Make(props: { onMade: () => void }) {
  const act = useAction();
  const [weeks, setWeeks] = useState("16");
  const [style, setStyle] = useState("");
  const [view, setView] = useState("front");
  const [cutKind, setCutKind] = useState("haircut");
  const [shopId, setShopId] = useState("");
  const [pieces, setPieces] = useState<number[]>([]);
  const shop = useGet<ShopRow[]>("/api/style/shopping?bought=no");
  const ward = useGet<Piece[]>("/api/style/wardrobe?sort=type");
  const cuts = useGet<{
    faceShape: string | null;
    haircuts: { name: string; tellBarber?: string }[];
  }>("/api/darsana/haircuts");
  const go = (path: string, body: unknown) =>
    act.run(() => post(path, body)).then((ok) => ok && props.onMade());
  return (
    <Card title="Imagine">
      <div className="form">
        <div className="small">Future self</div>
        <div className="row wrap">
          <Select
            label="At"
            value={weeks}
            options={["8", "16", "26", "52"].map((w) => ({ id: w, label: `${w} weeks` }))}
            onChange={setWeeks}
          />
          <button
            type="button"
            className="pill small on"
            disabled={act.busy}
            onClick={() => go("/api/darsana/future", { weeks: Number(weeks) })}
          >
            Imagine me
          </button>
        </div>
      </div>
      <div className="form">
        <div className="small">Try on</div>
        <div className="row wrap">
          <Select
            label="From the list"
            value={shopId}
            options={[
              { id: "", label: "nothing" },
              ...(shop.data ?? []).map((s) => ({ id: String(s.id), label: s.item })),
            ]}
            onChange={setShopId}
          />
        </div>
        {(ward.data ?? []).length > 0 && (
          <div className="row wrap xs">
            <span className="faint">or your pieces:</span>
            {(ward.data ?? []).slice(0, 24).map((p) => (
              <button
                key={p.id}
                type="button"
                className={`pill small ${pieces.includes(p.id) ? "on" : ""}`}
                aria-pressed={pieces.includes(p.id)}
                onClick={() =>
                  setPieces((x) =>
                    x.includes(p.id) ? x.filter((y) => y !== p.id) : [...x, p.id].slice(-4),
                  )
                }
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
        <div className="row">
          <button
            type="button"
            className="pill small on"
            disabled={act.busy || (!shopId && !pieces.length)}
            onClick={() =>
              go("/api/darsana/try-on", {
                ...(shopId ? { shoppingId: Number(shopId) } : {}),
                ...(pieces.length ? { itemIds: pieces } : {}),
              })
            }
          >
            Try it on
          </button>
        </div>
      </div>
      <div className="form">
        <div className="small">Haircut or beard</div>
        {cuts.data && cuts.data.haircuts.length > 0 && (
          <div className="row wrap xs">
            <span className="faint">for your {cuts.data.faceShape ?? ""} face:</span>
            {cuts.data.haircuts.map((h) => (
              <button
                key={h.name}
                type="button"
                className={`pill small ${style === h.name ? "on" : ""}`}
                onClick={() => setStyle(h.name)}
              >
                {h.name}
              </button>
            ))}
          </div>
        )}
        <div className="row wrap">
          <input
            className="input f1"
            maxLength={120}
            placeholder="Style (textured crop, short boxed beard)"
            value={style}
            onChange={(e) => setStyle(e.target.value)}
          />
          <Select
            label="Kind"
            value={cutKind}
            options={[
              { id: "haircut", label: "Haircut" },
              { id: "beard", label: "Beard" },
            ]}
            onChange={setCutKind}
          />
          <Select
            label="View"
            value={view}
            options={[
              { id: "front", label: "Front" },
              { id: "side", label: "Side" },
            ]}
            onChange={setView}
          />
        </div>
        <div className="row">
          <button
            type="button"
            className="pill small on"
            disabled={act.busy || style.trim().length < 2}
            onClick={() =>
              go("/api/darsana/haircut", {
                style: style.trim(),
                view,
                kind: cutKind,
                ...(cuts.data?.haircuts.find((h) => h.name === style)?.tellBarber
                  ? { tellBarber: cuts.data.haircuts.find((h) => h.name === style)!.tellBarber }
                  : {}),
              })
            }
          >
            Show it on me
          </button>
        </div>
      </div>
      {act.busy && (
        <div className="xs wait">
          Imagining… (an image takes a few seconds and costs a few cents)
        </div>
      )}
      {act.error && <div className="note bad xs">{act.error}</div>}
    </Card>
  );
}

function Gallery(props: { tick: number; onChange: () => void }) {
  const [kind, setKind] = useState("");
  const [kept, setKept] = useState("");
  const list = useList<Img>(
    "/api/darsana/images",
    SORTS,
    { kind: kind || undefined, kept: kept || undefined },
    props.tick,
  );
  const act = useAction();
  return (
    <Card title="Gallery">
      <ListTools
        list={list}
        sorts={SORTS}
        placeholder="Search imagined pictures: kind, style, piece"
      >
        <Select label="Kind" value={kind} options={KINDS} onChange={setKind} />
        <Select
          label="Show"
          value={kept}
          options={[
            { id: "", label: "Kept" },
            { id: "no", label: "Put away" },
            { id: "all", label: "All" },
          ]}
          onChange={setKept}
        />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {list.rows && (
        <ListStatus
          n={list.rows.length}
          noun="imagined picture"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={!!kind || !!kept}
          empty="Nothing imagined yet. Add your photos in Rūpa, then imagine your future self, a try-on or a haircut."
        />
      )}
      {list.rows && list.rows.length > 0 && (
        <div className="gallery">
          {list.rows.map((i) => (
            <figure key={i.id} className="gal-item">
              <div className="tin-img">
                <img src={i.url} alt={`imagined: ${caption(i)}`} loading="lazy" />
                <Imagined />
              </div>
              <figcaption className="stack">
                <span className="small">{caption(i)}</span>
                {i.data.numbers?.perWeekKg != null && (
                  <span className="xs dim">
                    {i.data.numbers.fromKg} → {i.data.numbers.toKg} kg at {i.data.numbers.perWeekKg}{" "}
                    kg a week
                  </span>
                )}
                {i.data.tellBarber && (
                  <span className="xs dim">Tell the barber: “{i.data.tellBarber}”</span>
                )}
                <span className="xs faint">
                  {cap(i.kind)} · {when(i.createdAt)}
                  {i.costUsd != null ? ` · $${i.costUsd.toFixed(3)}` : ""}
                </span>
                <span>
                  <button
                    type="button"
                    className="pill small ghost"
                    onClick={() =>
                      act
                        .run(() => patch(`/api/darsana/images/${i.id}`, { kept: !i.kept }))
                        .then((ok) => ok && props.onChange())
                    }
                  >
                    {i.kept ? "Put away" : "Keep"}
                  </button>
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </Card>
  );
}
