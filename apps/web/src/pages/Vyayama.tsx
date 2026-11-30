/** Vyāyāma: the gym. Today's session and rest timer, the exercise library with the 3D figure, history, places, the programme. */
import { useState } from "react";
import { History } from "../gym/History";
import { Library } from "../gym/Library";
import { Places } from "../gym/Places";
import { Programme } from "../gym/Programme";
import { Today } from "../gym/Today";
import { PageHead } from "../ui";

const TABS = [
  { id: "today", label: "Today" },
  { id: "library", label: "Exercises" },
  { id: "history", label: "History" },
  { id: "programme", label: "Programme" },
  { id: "places", label: "Places" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const KEY = "sarathi.vyayama.tab";
function loadTab(): Tab {
  const h = location.hash.replace("#", "").split("/")[0];
  if (TABS.some((t) => t.id === h)) return h as Tab;
  try {
    const t = localStorage.getItem(KEY);
    if (TABS.some((x) => x.id === t)) return t as Tab;
  } catch {}
  return "today";
}

export function Vyayama() {
  const [tab, setTabState] = useState<Tab>(loadTab);
  // #library/goblet-squat opens an exercise directly
  const [slug, setSlug] = useState<string | null>(
    () => decodeURIComponent(location.hash.split("/")[1] ?? "") || null,
  );
  const setTab = (t: Tab) => {
    setTabState(t);
    try {
      localStorage.setItem(KEY, t);
    } catch {}
  };
  const openExercise = (s: string) => {
    setSlug(s);
    setTab("library");
  };
  return (
    <>
      <PageHead title="Vyāyāma" sub="gym">
        <div className="seg vyayama-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              type="button"
              role="tab"
              key={t.id}
              aria-selected={tab === t.id}
              className={tab === t.id ? "on" : ""}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </PageHead>
      {tab === "today" && (
        <Today onProgramme={() => setTab("programme")} onExercise={openExercise} />
      )}
      {tab === "library" && <Library slug={slug} onPick={setSlug} />}
      {tab === "history" && <History />}
      {tab === "programme" && <Programme onExercise={openExercise} />}
      {tab === "places" && <Places />}
    </>
  );
}
