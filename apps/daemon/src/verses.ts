/**
 * Imports the Bhagavad Gītā into the verse library from the published
 * dataset vedicscriptures/bhagavad-gita-data (GPL-3.0): the Sanskrit and
 * transliteration as published, Swami Sivananda's English translation.
 * Nothing is rewritten; the source is stored with every verse.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { VERSE_THEMES } from "./brain.js";
import type { Store } from "./store.js";

export const GITA_SOURCE = "github.com/vedicscriptures/bhagavad-gita-data (GPL-3.0)";
export const GITA_TARBALL =
  "https://codeload.github.com/vedicscriptures/bhagavad-gita-data/tar.gz/refs/heads/main";

interface Slok {
  chapter: number;
  verse: number;
  slok: string;
  transliteration?: string;
  siva?: { author?: string; et?: string };
}

/** Reads every slok/*.json under dir (the dataset's root) and writes them to the library. */
export async function importGita(store: Store, dir: string): Promise<number> {
  const slokDir = join(dir, "slok");
  const rows = readdirSync(slokDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(slokDir, f), "utf8")) as Slok)
    .filter((s) => Number.isInteger(s.chapter) && Number.isInteger(s.verse) && s.slok)
    .map((s) => ({
      id: `BG ${s.chapter}.${s.verse}`,
      work: "Bhagavad Gītā",
      chapter: s.chapter,
      verse: s.verse,
      sanskrit: s.slok.trim(),
      transliteration: s.transliteration?.trim() ?? null,
      // The dataset prefixes each translation with its number ("2.47 Thy right…").
      translation: s.siva?.et?.replace(/^\s*\d+\.\d+\s*/, "").trim() ?? null,
      translator: s.siva?.author ?? null,
      source: GITA_SOURCE,
      themes: [] as string[],
    }));
  const n = await store.upsertVerses(rows);
  await store.tagVerses(VERSE_THEMES);
  return n;
}
