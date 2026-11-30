/** Rūpa: style. Appearance and palette, today's outfit, the wardrobe, routines, skin products, the shopping list. */
import { useRef, useState } from "react";
import { del, patch, post } from "../api";
import { cap, count, rupees, shortDay } from "../format";
import {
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

// ---------- types (the daemon's rows, as JSON) ----------

interface Palette {
  season: string;
  words: string;
  best: string[];
  neutrals: string[];
  avoid: string[];
}
interface Photo {
  id: number;
  kind: string;
  url: string;
  takenAt: string;
}
export interface Piece {
  id: number;
  name: string;
  type: string;
  colour: string | null;
  colourName: string | null;
  hex: string | null;
  fit: string | null;
  formality: number | null;
  seasons: string[];
  occasions: string[];
  paletteFit: string | null;
  wornCount: number;
  lastWorn: string | null;
  state: string;
  photoUrl: string | null;
  createdAt: string;
}
interface Outfit {
  id: number;
  day: string;
  text: string;
  occasion: string | null;
  worn: boolean;
  rating: number | null;
  feedback: string | null;
  weather: { why?: string[]; missing?: string[]; known?: boolean; place?: string } | null;
  items: Piece[];
}
interface Routine {
  id: number;
  kind: string;
  name: string;
  slot: string;
  steps: { step: string; productId?: number | null }[];
  every: string | null;
  lastDone: string | null;
  active: boolean;
}
interface Clash {
  level: "bad" | "wait";
  slot: string;
  text: string;
}
interface Product {
  id: number;
  name: string;
  brand: string | null;
  role: string | null;
  ingredients: string[];
  opened: string | null;
  runsOut: string | null;
  active: boolean;
  expiry: { until: string | null; status: "ok" | "soon" | "expired" | "unknown" };
  createdAt: string;
}
interface Shop {
  id: number;
  item: string;
  why: string | null;
  category: string;
  pricePaise: number | null;
  link: string | null;
  priority: number;
  bought: boolean;
  createdAt: string;
}
interface Gap {
  key: string;
  what: string;
  why: string;
  priority: number;
}
interface Overview {
  today: string;
  appearance: { data: Record<string, unknown>; createdAt: string } | null;
  palette: Palette | null;
  outfit: Outfit | null;
  report: {
    breakdown: {
      total: number;
      byPaletteFit: Record<string, number>;
      byOccasion: Record<string, number>;
      byType: Record<string, number>;
    };
    gaps: Gap[];
  };
  routines: Routine[];
  due: number[];
  clashes: Clash[];
  setup: string[];
  settings: {
    location: { name?: string; lat: number; lon: number } | null;
    style: Record<string, number>;
    outfitAt: string;
  };
  photos: Photo[];
}

// ---------- a photo from a file input, as a data URL (scaled down first) ----------

/** Reads an image file and scales it to at most `max` px on the long side, as a JPEG data URL. */
export async function fileToDataUrl(file: File, max = 1600): Promise<string> {
  const raw = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error("couldn't read that file"));
    r.readAsDataURL(file);
  });
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error("not an image"));
      img.src = raw;
    });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    if (k === 1 && file.size < 2_000_000) return raw;
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.88);
  } catch {
    return raw;
  }
}

/** A round button that opens the file picker (or the camera on a phone). */
export function PhotoButton(props: {
  label: string;
  onPick: (dataUrl: string) => Promise<unknown> | undefined;
  busy?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={props.className ?? "pill small"}
        disabled={props.busy}
        onClick={() => ref.current?.click()}
      >
        {props.busy ? "Working…" : props.label}
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) await props.onPick(await fileToDataUrl(f));
        }}
      />
    </>
  );
}

// ---------- the page ----------

export function Rupa() {
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const o = useGet<Overview>("/api/style", tick);
  const v = o.data;
  return (
    <>
      <PageHead title="Rūpa" sub="style: looks, clothes and care">
        {v?.palette && <span className="pill">{v.palette.season}</span>}
        {v && <span className="pill">{count(v.report.breakdown.total, "piece")}</span>}
      </PageHead>
      {o.error && !v && <ErrorNote onRetry={o.reload}>{o.error}</ErrorNote>}
      {v && v.setup.length > 0 && <Setup v={v} onChange={refresh} />}
      {v && (
        <div className="grid rupa">
          <Look v={v} onChange={refresh} />
          <TodayOutfit v={v} onChange={refresh} />
        </div>
      )}
      {v && <Wardrobe v={v} tick={tick} onChange={refresh} />}
      {v && (
        <div className="grid rupa">
          <Routines v={v} tick={tick} onChange={refresh} />
          <Products tick={tick} onChange={refresh} />
        </div>
      )}
      {v && <Shopping tick={tick} onChange={refresh} />}
    </>
  );
}

function Setup(props: { v: Overview; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState("");
  const [office, setOffice] = useState(String(props.v.settings.style.officeDaysPerWeek ?? ""));
  const [formal, setFormal] = useState(String(props.v.settings.style.formalEventsPerMonth ?? ""));
  const [gym, setGym] = useState(String(props.v.settings.style.gymDaysPerWeek ?? ""));
  const act = useAction();
  const n = (s: string) => (s.trim() === "" ? undefined : Number(s));
  return (
    <div className="note wait">
      <div className="stack">
        <span>
          The style coach still needs: {props.v.setup.join("; ")}. Tell Sārathi in Saṃvāda, or add
          them here.
        </span>
        {open && (
          <form
            className="row wrap"
            onSubmit={(e) => {
              e.preventDefault();
              act
                .run(() =>
                  post("/api/style/settings", {
                    ...(place.trim() ? { place: place.trim() } : {}),
                    ...(n(office) != null ? { officeDaysPerWeek: n(office) } : {}),
                    ...(n(formal) != null ? { formalEventsPerMonth: n(formal) } : {}),
                    ...(n(gym) != null ? { gymDaysPerWeek: n(gym) } : {}),
                  }),
                )
                .then((ok) => ok && (setOpen(false), props.onChange()));
            }}
          >
            <input
              className="input f1"
              placeholder={props.v.settings.location?.name ?? "Your town (for the weather)"}
              value={place}
              onChange={(e) => setPlace(e.target.value)}
            />
            <input
              className="input amt"
              type="number"
              min={0}
              max={7}
              placeholder="Office days/wk"
              value={office}
              onChange={(e) => setOffice(e.target.value)}
            />
            <input
              className="input amt"
              type="number"
              min={0}
              max={31}
              placeholder="Formal events/mo"
              value={formal}
              onChange={(e) => setFormal(e.target.value)}
            />
            <input
              className="input amt"
              type="number"
              min={0}
              max={7}
              placeholder="Gym days/wk"
              value={gym}
              onChange={(e) => setGym(e.target.value)}
            />
            <button type="submit" className="btn" disabled={act.busy}>
              Save
            </button>
            {act.error && <span className="xs bad">{act.error}</span>}
          </form>
        )}
      </div>
      {!open && (
        <button type="button" className="pill small" onClick={() => setOpen(true)}>
          Set town and week
        </button>
      )}
    </div>
  );
}

const PHOTO_KINDS = [
  { id: "face", label: "Face (front)" },
  { id: "face-side", label: "Face (side)" },
  { id: "hair", label: "Hair" },
  { id: "skin", label: "Skin" },
  { id: "body", label: "Full body" },
  { id: "progress", label: "Progress" },
];

function Swatches(props: { label: string; colours: string[]; tone?: string }) {
  if (!props.colours.length) return null;
  return (
    <div className="swatch-row">
      <span className={`xs ${props.tone ?? "faint"}`}>{props.label}</span>
      <div className="swatches">
        {props.colours.map((c) => (
          <span
            key={c}
            className="swatch"
            style={{ background: c }}
            title={c}
            role="img"
            aria-label={c}
          />
        ))}
      </div>
    </div>
  );
}

function Look(props: { v: Overview; onChange: () => void }) {
  const [kind, setKind] = useState("face");
  const up = useAction();
  const read = useAction();
  const a = props.v.appearance?.data as
    | {
        faceShape?: string;
        undertone?: string;
        contrast?: string;
        eyeColour?: string;
        hair?: { type?: string; density?: string; colour?: string };
        skin?: { type?: string; concerns?: string[]; tone?: string };
        notes?: string;
        medical?: string | null;
        haircuts?: { name: string; tellBarber?: string }[];
      }
    | undefined;
  const p = props.v.palette;
  return (
    <Card
      title="Appearance and colours"
      aside={
        <div className="row">
          <Select label="Photo" value={kind} options={PHOTO_KINDS} onChange={setKind} />
          <PhotoButton
            label="+ Add"
            busy={up.busy}
            onPick={(dataUrl) =>
              up
                .run(() => post("/api/style/photos", { dataUrl, kind }))
                .then((ok) => ok && props.onChange())
            }
          />
        </div>
      }
    >
      {props.v.photos.length > 0 ? (
        <div className="thumbs">
          {props.v.photos.slice(0, 8).map((ph) => (
            <figure key={ph.id} className="thumb">
              <img src={ph.url} alt={`your ${ph.kind.replace("-", " ")}`} loading="lazy" />
              <figcaption className="xs faint">{cap(ph.kind.replace("-", " "))}</figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <Empty>
          Add a face photo (front and side), hair, skin and a full-body photo. They stay on this
          laptop and go only to the model that reads them.
        </Empty>
      )}
      {up.error && <div className="xs bad">{up.error}</div>}
      {a ? (
        <dl className="facts">
          {a.faceShape && (
            <>
              <dt>Face</dt>
              <dd>{cap(a.faceShape)}</dd>
            </>
          )}
          {a.hair && (
            <>
              <dt>Hair</dt>
              <dd>{[a.hair.type, a.hair.density, a.hair.colour].filter(Boolean).join(", ")}</dd>
            </>
          )}
          {a.skin && (
            <>
              <dt>Skin</dt>
              <dd>
                {[a.skin.type, a.skin.tone, ...(a.skin.concerns ?? [])].filter(Boolean).join(", ")}
              </dd>
            </>
          )}
          {a.undertone && (
            <>
              <dt>Undertone</dt>
              <dd>
                {cap(a.undertone)}
                {a.contrast ? `, ${a.contrast} contrast` : ""}
              </dd>
            </>
          )}
        </dl>
      ) : null}
      {a?.medical && <div className="note wait xs">For a dermatologist: {a.medical}</div>}
      {p ? (
        <div className="stack">
          <div className="small">
            <b>{p.season}</b> <span className="dim">· {p.words}</span>
          </div>
          <Swatches label="Best" colours={p.best} />
          <Swatches label="Neutrals" colours={p.neutrals} />
          <Swatches label="Avoid near the face" colours={p.avoid} tone="peach" />
        </div>
      ) : (
        <div className="xs faint">The colour palette comes from the photos.</div>
      )}
      {a?.haircuts && a.haircuts.length > 0 && (
        <div className="xs dim">
          Haircuts that suit you: {a.haircuts.map((h) => h.name).join(", ")} (see them on you in
          Darśana)
        </div>
      )}
      <div className="row">
        <button
          type="button"
          className="pill small"
          disabled={read.busy || props.v.photos.length === 0}
          onClick={() =>
            read
              .run(() => post("/api/style/appearance/analyse", {}))
              .then((ok) => ok && props.onChange())
          }
        >
          {read.busy ? "Reading the photos…" : a ? "Read my photos again" : "Read my photos"}
        </button>
      </div>
      {read.error && <div className="xs bad">{read.error}</div>}
    </Card>
  );
}

const OCCASIONS = ["office", "casual", "gym", "festive", "formal", "date", "travel"];

function TodayOutfit(props: { v: Overview; onChange: () => void }) {
  const o = props.v.outfit;
  const [occasion, setOccasion] = useState(o?.occasion ?? "");
  const act = useAction();
  const go = (fn: () => Promise<unknown>) => act.run(fn).then((ok) => ok && props.onChange());
  return (
    <Card
      title="Today's outfit"
      aside={
        <div className="row">
          <Select
            label="For"
            value={occasion}
            options={[
              { id: "", label: "the day" },
              ...OCCASIONS.map((x) => ({ id: x, label: cap(x) })),
            ]}
            onChange={setOccasion}
          />
          <button
            type="button"
            className="pill small"
            disabled={act.busy || o?.worn}
            onClick={() => go(() => post("/api/style/outfit", occasion ? { occasion } : {}))}
          >
            {o ? "Choose again" : "Choose"}
          </button>
        </div>
      }
    >
      {!o ? (
        <Empty>
          No outfit yet. It's chosen each morning at {props.v.settings.outfitAt} from the weather,
          the day and what's clean.
        </Empty>
      ) : (
        <>
          <div className="outfit-text">{o.text}</div>
          {o.items.length > 0 && (
            <div className="thumbs">
              {o.items.map((i) => (
                <figure key={i.id} className="thumb">
                  {i.photoUrl ? (
                    <img src={i.photoUrl} alt={i.name} loading="lazy" />
                  ) : (
                    <span
                      className="thumb-colour"
                      style={{ background: i.hex ?? "var(--track)" }}
                    />
                  )}
                  <figcaption className="xs faint">{i.name}</figcaption>
                </figure>
              ))}
            </div>
          )}
          {o.weather?.why && <div className="xs dim">{o.weather.why.join(" · ")}</div>}
          {o.weather?.known === false && (
            <div className="xs wait">No weather: set your town to dress for it.</div>
          )}
          {o.weather?.missing && o.weather.missing.length > 0 && (
            <div className="xs peach">Nothing clean for: {o.weather.missing.join(", ")}</div>
          )}
          <div className="row wrap">
            {o.worn ? (
              <span className="pill small done-pill">✓ Worn</span>
            ) : (
              <button
                type="button"
                className="pill small on"
                disabled={act.busy}
                onClick={() => go(() => post("/api/style/outfit/wore", {}))}
              >
                I wore it
              </button>
            )}
            {["Felt great", "Too warm", "Too cold"].map((f) => (
              <button
                key={f}
                type="button"
                className={`pill small ${o.feedback === f.toLowerCase() ? "on" : ""}`}
                disabled={act.busy}
                aria-pressed={o.feedback === f.toLowerCase()}
                onClick={() =>
                  go(() =>
                    post("/api/style/outfit/rate", {
                      feedback: f.toLowerCase(),
                      rating: f === "Felt great" ? 5 : 3,
                    }),
                  )
                }
              >
                {f}
              </button>
            ))}
          </div>
        </>
      )}
      {act.error && <div className="xs bad">{act.error}</div>}
    </Card>
  );
}

const PIECE_SORTS: SortOption<Piece>[] = [
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "worn", label: "Most worn", server: "worn" },
  { id: "worn-asc", label: "Least worn", server: "worn-asc" },
  { id: "last-worn", label: "Worn lately", server: "last-worn" },
  { id: "type", label: "Type", server: "type" },
];
const TYPES = ["top", "bottom", "layer", "shoes", "ethnic", "accessory"];
const FITS = [
  { id: "", label: "All" },
  { id: "in", label: "In palette" },
  { id: "neutral", label: "Neutral" },
  { id: "off", label: "Off palette" },
];
const STATES = [
  { id: "", label: "In use" },
  { id: "clean", label: "Clean" },
  { id: "laundry", label: "In the wash" },
  { id: "gone", label: "Given away" },
];

function Wardrobe(props: { v: Overview; tick: number; onChange: () => void }) {
  const [type, setType] = useState("");
  const [occasion, setOccasion] = useState("");
  const [fit, setFit] = useState("");
  const [state, setState] = useState("");
  const list = useList<Piece>(
    "/api/style/wardrobe",
    PIECE_SORTS,
    {
      type: type || undefined,
      occasion: occasion || undefined,
      fit: fit || undefined,
      state: state || undefined,
    },
    props.tick,
  );
  const filtered = !!(type || occasion || fit || state);
  const add = useAction();
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const b = props.v.report.breakdown;
  const laundry = (list.rows ?? []).filter((r) => r.state === "laundry").length;
  return (
    <Card
      title="Wardrobe"
      aside={
        <div className="row">
          {laundry > 0 && (
            <button
              type="button"
              className="pill small"
              onClick={() =>
                act
                  .run(() => post("/api/style/wardrobe/clean", {}))
                  .then((ok) => ok && props.onChange())
              }
            >
              Laundry's done
            </button>
          )}
          <PhotoButton
            label="+ Piece by photo"
            className="pill small on"
            busy={add.busy}
            onPick={(dataUrl) =>
              add
                .run(() => post("/api/style/wardrobe", { dataUrl }))
                .then((ok) => ok && props.onChange())
            }
          />
          {!adding && (
            <button type="button" className="pill small" onClick={() => setAdding(true)}>
              + By hand
            </button>
          )}
        </div>
      }
    >
      {add.error && <div className="xs bad">{add.error}</div>}
      {adding && <AddPiece onClose={() => setAdding(false)} onAdded={props.onChange} />}
      {b.total > 0 && (
        <div className="row wrap xs">
          {Object.entries(b.byPaletteFit).map(([k, n]) => (
            <span key={k} className="chip">
              {k === "in" ? "In palette" : k === "off" ? "Off palette" : cap(k)} · {n}
            </span>
          ))}
          {Object.entries(b.byType).map(([k, n]) => (
            <span key={k} className="chip">
              {cap(k)} · {n}
            </span>
          ))}
          {Object.entries(b.byOccasion).map(([k, n]) => (
            <span key={k} className="chip">
              {cap(k)} · {n}
            </span>
          ))}
        </div>
      )}
      {props.v.report.gaps.length > 0 && (
        <div className="gaps-list xs">
          <span className="peach">Thin spots:</span>{" "}
          {props.v.report.gaps.map((g) => `${g.what} (${g.why})`).join(" · ")}
        </div>
      )}
      <ListTools
        list={list}
        sorts={PIECE_SORTS}
        placeholder="Search the wardrobe: name, colour, type, occasion"
      >
        <Select
          label="Type"
          value={type}
          options={[{ id: "", label: "All" }, ...TYPES.map((t) => ({ id: t, label: cap(t) }))]}
          onChange={setType}
        />
        <Select
          label="Occasion"
          value={occasion}
          options={[{ id: "", label: "All" }, ...OCCASIONS.map((t) => ({ id: t, label: cap(t) }))]}
          onChange={setOccasion}
        />
        <Select label="Palette" value={fit} options={FITS} onChange={setFit} />
        <Select label="Show" value={state} options={STATES} onChange={setState} />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {list.rows && (
        <ListStatus
          n={list.rows.length}
          noun="piece"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={filtered}
          empty="No pieces yet. Photograph each piece once (laid flat or on a hanger) and Sārathi tags it."
        />
      )}
      {list.rows && list.rows.length > 0 && (
        <div className="ward-grid">
          {list.rows.map((p) => (
            <article key={p.id} className={`ward-tile ${p.state !== "clean" ? "dimmed" : ""}`}>
              {p.photoUrl ? (
                <img src={p.photoUrl} alt={p.name} loading="lazy" />
              ) : (
                <span className="ward-colour" style={{ background: p.hex ?? "var(--track)" }} />
              )}
              <div className="ward-body">
                <div className="small ward-name">{p.name}</div>
                <div className="xs faint">
                  {cap(p.type)}
                  {p.colourName ? ` · ${p.colourName}` : ""}
                  {p.formality ? ` · formality ${p.formality}` : ""}
                </div>
                <div className="row wrap xs">
                  {p.paletteFit && (
                    <span className={`chip ${p.paletteFit === "off" ? "peach" : ""}`}>
                      {p.paletteFit === "in"
                        ? "in palette"
                        : p.paletteFit === "off"
                          ? "off palette"
                          : "neutral"}
                    </span>
                  )}
                  {p.state === "laundry" && <span className="chip wait">in the wash</span>}
                  <span className="faint">
                    worn {p.wornCount}×{p.lastWorn ? `, last ${shortDay(p.lastWorn)}` : ""}
                  </span>
                </div>
                <div className="row xs">
                  <button
                    type="button"
                    className="pill small ghost"
                    onClick={() =>
                      act
                        .run(() =>
                          patch(`/api/style/wardrobe/${p.id}`, {
                            state: p.state === "clean" ? "laundry" : "clean",
                          }),
                        )
                        .then((ok) => ok && props.onChange())
                    }
                  >
                    {p.state === "clean" ? "To the wash" : "Clean"}
                  </button>
                  {p.state !== "gone" && (
                    <button
                      type="button"
                      className="pill small ghost"
                      onClick={() =>
                        confirm(`Mark “${p.name}” as given away?`) &&
                        act
                          .run(() => patch(`/api/style/wardrobe/${p.id}`, { state: "gone" }))
                          .then((ok) => ok && props.onChange())
                      }
                    >
                      Given away
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      {act.error && <div className="xs bad">{act.error}</div>}
    </Card>
  );
}

function AddPiece(props: { onClose: () => void; onAdded: () => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState("top");
  const [colour, setColour] = useState("");
  const [hex, setHex] = useState("#808080");
  const [formality, setFormality] = useState("2");
  const [occ, setOcc] = useState<string[]>([]);
  const act = useAction();
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        act
          .run(() =>
            post("/api/style/wardrobe", {
              name: name.trim(),
              type,
              ...(colour.trim() ? { colour: colour.trim(), hex } : {}),
              formality: Number(formality),
              occasions: occ,
            }),
          )
          .then((ok) => ok && (props.onAdded(), props.onClose()));
      }}
    >
      <div className="row wrap">
        <input
          className="input f1"
          required
          maxLength={120}
          placeholder="Name (navy overshirt)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Select
          label="Type"
          value={type}
          options={TYPES.map((t) => ({ id: t, label: cap(t) }))}
          onChange={setType}
        />
        <Select
          label="Formality"
          value={formality}
          options={["1", "2", "3", "4", "5"].map((x) => ({ id: x, label: x }))}
          onChange={setFormality}
        />
      </div>
      <div className="row wrap">
        <input
          className="input f1"
          maxLength={60}
          placeholder="Colour name (navy)"
          value={colour}
          onChange={(e) => setColour(e.target.value)}
        />
        <input
          className="colour-in"
          type="color"
          value={hex}
          onChange={(e) => setHex(e.target.value)}
          aria-label="Colour"
        />
      </div>
      <div className="row wrap">
        {OCCASIONS.map((o) => (
          <button
            key={o}
            type="button"
            className={`pill small ${occ.includes(o) ? "on" : ""}`}
            aria-pressed={occ.includes(o)}
            onClick={() => setOcc((x) => (x.includes(o) ? x.filter((y) => y !== o) : [...x, o]))}
          >
            {cap(o)}
          </button>
        ))}
      </div>
      <div className="row">
        <button type="submit" className="btn" disabled={act.busy}>
          Add piece
        </button>
        <button type="button" className="btn ghost" onClick={props.onClose}>
          Cancel
        </button>
      </div>
      {act.error && <div className="xs bad">{act.error}</div>}
    </form>
  );
}

function Routines(props: { v: Overview; tick: number; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const act = useAction();
  const SLOT: Record<string, string> = {
    am: "Morning",
    pm: "Night",
    weekly: "Weekly",
    monthly: "Monthly",
  };
  return (
    <Card
      title="Routines"
      aside={
        !adding && (
          <button type="button" className="pill small" onClick={() => setAdding(true)}>
            + Routine
          </button>
        )
      }
    >
      {props.v.clashes.map((c) => (
        <div key={c.text} className={`note ${c.level} xs`}>
          {c.text}
        </div>
      ))}
      {adding && <AddRoutine onClose={() => setAdding(false)} onAdded={props.onChange} />}
      {props.v.routines.length === 0 && !adding ? (
        <Empty>
          Start from what you already do: your morning and night skin care, step by step. Each
          becomes a daily nitya karma.
        </Empty>
      ) : (
        <ul className="lines">
          {props.v.routines.map((r) => (
            <li key={r.id} className="routine">
              <div className="row between">
                <span className="small">
                  <span className="faint">{SLOT[r.slot] ?? r.slot}</span> · {r.name}
                  {!r.active && <span className="faint"> (paused)</span>}
                </span>
                <span className="row">
                  {props.v.due.includes(r.id) && <span className="pill small wait-pill">due</span>}
                  {(r.slot === "weekly" || r.slot === "monthly") && (
                    <button
                      type="button"
                      className="pill small ghost"
                      onClick={() =>
                        act
                          .run(() => post(`/api/style/routines/${r.id}/done`, {}))
                          .then((ok) => ok && props.onChange())
                      }
                    >
                      Done today
                    </button>
                  )}
                  <button
                    type="button"
                    className="pill small ghost"
                    onClick={() =>
                      act
                        .run(() => patch(`/api/style/routines/${r.id}`, { active: !r.active }))
                        .then((ok) => ok && props.onChange())
                    }
                  >
                    {r.active ? "Pause" : "Resume"}
                  </button>
                </span>
              </div>
              <div className="xs dim">
                {r.steps.map((s) => s.step).join(" → ") || "no steps"}
                {r.every ? ` · ${r.every}` : ""}
                {r.lastDone ? ` · last ${shortDay(r.lastDone)}` : ""}
              </div>
            </li>
          ))}
        </ul>
      )}
      {act.error && <div className="xs bad">{act.error}</div>}
    </Card>
  );
}

function AddRoutine(props: { onClose: () => void; onAdded: () => void }) {
  const [name, setName] = useState("skin care");
  const [kind, setKind] = useState("skin");
  const [slot, setSlot] = useState("am");
  const [steps, setSteps] = useState("");
  const [every, setEvery] = useState("");
  const act = useAction();
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        act
          .run(() =>
            post("/api/style/routines", {
              kind,
              name: name.trim(),
              slot,
              steps: steps
                .split(/[,→\n]/)
                .map((s) => s.trim())
                .filter(Boolean)
                .map((step) => ({ step })),
              ...(every.trim() ? { every: every.trim() } : {}),
            }),
          )
          .then((ok) => ok && (props.onAdded(), props.onClose()));
      }}
    >
      <div className="row wrap">
        <input
          className="input f1"
          required
          maxLength={60}
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Select
          label="Kind"
          value={kind}
          options={["skin", "grooming", "hair"].map((x) => ({ id: x, label: cap(x) }))}
          onChange={setKind}
        />
        <Select
          label="When"
          value={slot}
          options={[
            { id: "am", label: "Morning" },
            { id: "pm", label: "Night" },
            { id: "weekly", label: "Weekly" },
            { id: "monthly", label: "Monthly" },
          ]}
          onChange={setSlot}
        />
      </div>
      <input
        className="input"
        placeholder="Steps in order, with commas (cleanser, moisturiser, sunscreen)"
        value={steps}
        onChange={(e) => setSteps(e.target.value)}
      />
      {(slot === "weekly" || slot === "monthly") && (
        <input
          className="input"
          placeholder="How often (every 4 weeks)"
          value={every}
          onChange={(e) => setEvery(e.target.value)}
        />
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={act.busy}>
          Add routine
        </button>
        <button type="button" className="btn ghost" onClick={props.onClose}>
          Cancel
        </button>
      </div>
      {act.error && <div className="xs bad">{act.error}</div>}
    </form>
  );
}

const PRODUCT_SORTS: SortOption<Product>[] = [
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "expiry", label: "Runs out first", server: "expiry" },
];

function Products(props: { tick: number; onChange: () => void }) {
  const list = useList<Product>("/api/style/products", PRODUCT_SORTS, {}, props.tick);
  const [adding, setAdding] = useState(false);
  const up = useAction();
  return (
    <Card
      title="Skin products"
      aside={
        <div className="row">
          <PhotoButton
            label="+ Label photo"
            busy={up.busy}
            onPick={(dataUrl) =>
              up
                .run(() => post("/api/style/products", { dataUrl }))
                .then((ok) => ok && props.onChange())
            }
          />
          {!adding && (
            <button type="button" className="pill small" onClick={() => setAdding(true)}>
              + By name
            </button>
          )}
        </div>
      }
    >
      {up.error && <div className="xs bad">{up.error}</div>}
      {adding && <AddProduct onClose={() => setAdding(false)} onAdded={props.onChange} />}
      <ListTools
        list={list}
        sorts={PRODUCT_SORTS}
        placeholder="Search products: name, brand, ingredient"
      />
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {list.rows && (
        <ListStatus
          n={list.rows.length}
          noun="product"
          searched={list.searched}
          sortLabel={list.sort.label}
          empty="No products yet. Photograph a label, and the ingredients are read from it."
        />
      )}
      {list.rows && list.rows.length > 0 && (
        <ul className="lines">
          {list.rows.map((p) => (
            <li key={p.id} className="row between small">
              <span>
                {p.name}
                <span className="faint">
                  {p.brand ? ` · ${p.brand}` : ""}
                  {p.role ? ` · ${p.role}` : ""}
                </span>
              </span>
              {p.expiry.status === "expired" ? (
                <span className="pill small bad-pill">expired {shortDay(p.expiry.until!)}</span>
              ) : p.expiry.status === "soon" ? (
                <span className="pill small wait-pill">use by {shortDay(p.expiry.until!)}</span>
              ) : p.expiry.until ? (
                <span className="xs faint">until {shortDay(p.expiry.until)}</span>
              ) : (
                <button
                  type="button"
                  className="pill small ghost"
                  onClick={() =>
                    up
                      .run(() =>
                        patch(`/api/style/products/${p.id}`, {
                          opened: new Date().toISOString().slice(0, 10),
                        }),
                      )
                      .then((ok) => ok && props.onChange())
                  }
                >
                  Opened today
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AddProduct(props: { onClose: () => void; onAdded: () => void }) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("moisturiser");
  const [ingredients, setIngredients] = useState("");
  const [opened, setOpened] = useState("");
  const act = useAction();
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        act
          .run(() =>
            post("/api/style/products", {
              name: name.trim(),
              role,
              ingredients: ingredients
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              ...(opened ? { opened } : {}),
            }),
          )
          .then((ok) => ok && (props.onAdded(), props.onClose()));
      }}
    >
      <div className="row wrap">
        <input
          className="input f1"
          required
          maxLength={120}
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Select
          label="Role"
          value={role}
          options={[
            "cleanser",
            "moisturiser",
            "sunscreen",
            "serum",
            "retinoid",
            "acid",
            "toner",
            "treatment",
            "other",
          ].map((x) => ({ id: x, label: cap(x) }))}
          onChange={setRole}
        />
      </div>
      <input
        className="input"
        placeholder="Key ingredients, with commas (niacinamide, zinc)"
        value={ingredients}
        onChange={(e) => setIngredients(e.target.value)}
      />
      <label className="field">
        Opened on
        <input
          className="input date"
          type="date"
          value={opened}
          onChange={(e) => setOpened(e.target.value)}
        />
      </label>
      <div className="row">
        <button type="submit" className="btn" disabled={act.busy}>
          Add product
        </button>
        <button type="button" className="btn ghost" onClick={props.onClose}>
          Cancel
        </button>
      </div>
      {act.error && <div className="xs bad">{act.error}</div>}
    </form>
  );
}

const SHOP_SORTS: SortOption<Shop>[] = [
  { id: "priority", label: "Most needed", server: "priority" },
  { id: "newest", label: "Newest", server: "newest" },
  { id: "oldest", label: "Oldest", server: "oldest" },
  { id: "name", label: "Name A–Z", server: "name" },
  { id: "name-desc", label: "Name Z–A", server: "name-desc" },
  { id: "price", label: "Price, low to high", server: "price" },
  { id: "price-desc", label: "Price, high to low", server: "price-desc" },
];

function Shopping(props: { tick: number; onChange: () => void }) {
  const [bought, setBought] = useState("no");
  const list = useList<Shop>("/api/style/shopping", SHOP_SORTS, { bought }, props.tick);
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const [item, setItem] = useState("");
  const [price, setPrice] = useState("");
  const [link, setLink] = useState("");
  const total = (list.rows ?? [])
    .filter((r) => !r.bought)
    .reduce((s, r) => s + (r.pricePaise ?? 0), 0);
  return (
    <Card
      title="What to buy"
      aside={
        <div className="row">
          <button
            type="button"
            className="pill small"
            disabled={act.busy}
            onClick={() =>
              act
                .run(() => post("/api/style/shopping/suggest", {}))
                .then((ok) => ok && props.onChange())
            }
          >
            Suggest from the gaps
          </button>
          {!adding && (
            <button type="button" className="pill small on" onClick={() => setAdding(true)}>
              + Add
            </button>
          )}
        </div>
      }
    >
      {adding && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            act
              .run(() =>
                post("/api/style/shopping", {
                  item: item.trim(),
                  ...(price ? { price: Number(price) } : {}),
                  ...(link.trim() ? { link: link.trim() } : {}),
                }),
              )
              .then(
                (ok) =>
                  ok &&
                  (setItem(""), setPrice(""), setLink(""), setAdding(false), props.onChange()),
              );
          }}
        >
          <div className="row wrap">
            <input
              className="input f1"
              required
              maxLength={160}
              placeholder="What (white sneakers)"
              value={item}
              onChange={(e) => setItem(e.target.value)}
            />
            <input
              className="input amt"
              type="number"
              min={0}
              placeholder="₹ about"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>
          <input
            className="input"
            type="url"
            placeholder="Link (optional)"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <div className="row">
            <button type="submit" className="btn" disabled={act.busy}>
              Add
            </button>
            <button type="button" className="btn ghost" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <ListTools list={list} sorts={SHOP_SORTS} placeholder="Search the list: item, why, category">
        <Select
          label="Show"
          value={bought}
          options={[
            { id: "no", label: "To buy" },
            { id: "yes", label: "Bought" },
            { id: "all", label: "All" },
          ]}
          onChange={setBought}
        />
      </ListTools>
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {list.rows && (
        <ListStatus
          n={list.rows.length}
          noun="item"
          searched={list.searched}
          sortLabel={list.sort.label}
          filtered={bought !== "no"}
          empty="Nothing to buy. “Suggest from the gaps” fills it from the wardrobe, in your colours and budget."
        />
      )}
      {list.rows && list.rows.length > 0 && (
        <ul className="lines">
          {list.rows.map((r) => (
            <li key={r.id} className="shop-row">
              <div className="row between">
                <span className="small">
                  {r.link ? (
                    <a href={r.link} target="_blank" rel="noreferrer noopener">
                      {r.item}
                    </a>
                  ) : (
                    r.item
                  )}
                  <span className="faint"> · {r.category}</span>
                </span>
                <span className="row">
                  {r.pricePaise != null && <span className="small">{rupees(r.pricePaise)}</span>}
                  {r.bought ? (
                    <span className="pill small done-pill">✓ Bought</span>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="pill small"
                        onClick={() => {
                          const p = prompt(
                            `What did “${r.item}” cost (₹)?`,
                            r.pricePaise != null ? String(r.pricePaise / 100) : "",
                          );
                          if (p === null) return;
                          act
                            .run(() =>
                              post(
                                `/api/style/shopping/${r.id}/bought`,
                                p.trim() ? { price: Number(p) } : {},
                              ),
                            )
                            .then((ok) => ok && props.onChange());
                        }}
                      >
                        Bought
                      </button>
                      <button
                        type="button"
                        className="pill small ghost"
                        aria-label={`Remove ${r.item}`}
                        onClick={() =>
                          confirm(`Remove “${r.item}”?`) &&
                          act
                            .run(() => del(`/api/style/shopping/${r.id}`))
                            .then((ok) => ok && props.onChange())
                        }
                      >
                        ✕
                      </button>
                    </>
                  )}
                </span>
              </div>
              {r.why && (
                <div className={`xs ${r.why.includes("over this month") ? "wait" : "dim"}`}>
                  {r.why}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {total > 0 && (
        <div className="xs faint">About {rupees(total)} for everything on the list.</div>
      )}
      {act.error && <div className="xs bad">{act.error}</div>}
    </Card>
  );
}
