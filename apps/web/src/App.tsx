/** The shell: the left nav, a tiny history router, and the theme. */
import { type MouseEvent, type ReactNode, useEffect, useState } from "react";
import { Anna } from "./pages/Anna";
import { Artha } from "./pages/Artha";
import { Atma } from "./pages/Atma";
import { Darsana } from "./pages/Darsana";
import { Itihasa } from "./pages/Itihasa";
import { Kala } from "./pages/Kala";
import { Kundali } from "./pages/Kundali";
import { Kuruksetra } from "./pages/Kuruksetra";
import { Rupa } from "./pages/Rupa";
import { Sakshi } from "./pages/Sakshi";
import { Samvada } from "./pages/Samvada";
import { Vidya } from "./pages/Vidya";
import { Vyayama } from "./pages/Vyayama";
import { Yatra } from "./pages/Yatra";
import { Wheel } from "./ui";

const PAGES = [
  { slug: "kuruksetra", name: "Kurukṣetra", gloss: "overview", Page: Kuruksetra },
  { slug: "samvada", name: "Saṃvāda", gloss: "talk", Page: Samvada },
  { slug: "artha", name: "Artha", gloss: "money", Page: Artha },
  { slug: "vyayama", name: "Vyāyāma", gloss: "gym", Page: Vyayama },
  { slug: "anna", name: "Anna", gloss: "food", Page: Anna },
  { slug: "rupa", name: "Rūpa", gloss: "style", Page: Rupa },
  { slug: "darsana", name: "Darśana", gloss: "what you'll become", Page: Darsana },
  { slug: "vidya", name: "Vidyā", gloss: "skills & books", Page: Vidya },
  { slug: "kala", name: "Kāla", gloss: "calendar & reviews", Page: Kala },
  { slug: "yatra", name: "Yātrā", gloss: "plan history", Page: Yatra },
  { slug: "kundali", name: "Kuṇḍalī", gloss: "life chart", Page: Kundali },
  { slug: "sakshi", name: "Sākṣī", gloss: "what it saw", Page: Sakshi },
  { slug: "itihasa", name: "Itihāsa", gloss: "records", Page: Itihasa },
  { slug: "atma", name: "Ātma", gloss: "what it knows", Page: Atma },
] as const;

const slugOf = () => location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "kuruksetra";

/** Goes to a page without a reload. */
export function go(slug: string) {
  if (slugOf() === slug) return;
  history.pushState(null, "", `/${slug}`);
  dispatchEvent(new PopStateEvent("popstate"));
}

/** A link inside the app. */
export function Link(props: { to: string; className?: string; children: ReactNode }) {
  return (
    <a
      href={`/${props.to}`}
      className={props.className}
      onClick={(e: MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        go(props.to);
      }}
    >
      {props.children}
    </a>
  );
}

type Theme = "auto" | "dark" | "light";
const THEME_KEY = "sarathi.theme";

function loadTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === "dark" || t === "light" ? t : "auto";
  } catch {
    return "auto";
  }
}

function useTheme() {
  const [theme, setTheme] = useState<Theme>(loadTheme);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    try {
      if (theme === "auto") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, theme);
    } catch {
      // a private window: the choice lasts for this visit
    }
  }, [theme]);
  return [theme, setTheme] as const;
}

export function App() {
  const [slug, setSlug] = useState(slugOf);
  const [theme, setTheme] = useTheme();
  useEffect(() => {
    const on = () => setSlug(slugOf());
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  const page = PAGES.find((p) => p.slug === slug) ?? PAGES[0];
  useEffect(() => {
    document.title = `${page.name} · Sārathi`;
  }, [page]);
  const { Page } = page;
  return (
    <div className="shell">
      <nav className="side" aria-label="Pages">
        <Link to="kuruksetra" className="brand">
          <Wheel size={26} className="kr" />
          <span>Sārathi</span>
          <span className="dev kr" lang="sa">
            सारथि
          </span>
        </Link>
        <div className="nav">
          {PAGES.map((p) => (
            <Link key={p.slug} to={p.slug} className={p === page ? "on" : ""}>
              <span>{p.name}</span>
              <small>{p.gloss}</small>
            </Link>
          ))}
        </div>
        <fieldset className="seg theme" aria-label="Theme">
          {(["auto", "dark", "light"] as const).map((t) => (
            <button
              key={t}
              type="button"
              className={theme === t ? "on" : ""}
              aria-pressed={theme === t}
              onClick={() => setTheme(t)}
            >
              {t === "auto" ? "Auto" : t === "dark" ? "Dark" : "Light"}
            </button>
          ))}
        </fieldset>
      </nav>
      <main className={`main page-${page.slug}`}>
        <Page key={page.slug} />
      </main>
    </div>
  );
}
