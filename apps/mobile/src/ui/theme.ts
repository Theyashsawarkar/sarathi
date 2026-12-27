/**
 * One palette per mode. Dark (the default) is true dark: the page is #000
 * (an OLED turns it off) and cards rise from it a shade at a time, edged by
 * hairlines; only
 * where you are (a near-white pill), the main button and the meaning
 * colours light up. Light is parchment, never white, the meaning colours
 * deepened to keep 4.5:1. Colour means something: red danger, green done,
 * yellow waiting, peach look here; teal is Sārathi's own (the logo).
 */
import { useColorScheme } from "react-native";

const dark = {
  dark: true,
  page: "#000000",
  card: "#0b0c0e",
  raise: "#141518",
  bar: "#111215",
  line: "rgba(255,255,255,0.09)",
  lineHi: "rgba(255,255,255,0.18)",
  ink: "#eef0f3",
  dim: "#9aa0aa",
  faint: "#6c727c",
  hi: "#f4f4f2",
  hiInk: "#111214",
  track: "#1b1d21",
  field: "#08090a",
  green: "#8ee2a6",
  red: "#ff9389",
  yellow: "#f3d47f",
  peach: "#f7b07d",
  teal: "#82ddd5",
  kr: "#5cb8d6",
  greenBg: "rgba(142,226,166,0.10)",
  redBg: "rgba(255,147,137,0.10)",
  yellowBg: "rgba(243,212,127,0.10)",
  peachBg: "rgba(247,176,125,0.10)",
};

export type Palette = typeof dark;

const light: Palette = {
  dark: false,
  page: "#f2eadb",
  card: "#f9f3e7",
  raise: "#fbf7ee",
  bar: "#fbf6ec",
  line: "rgba(70,45,20,0.16)",
  lineHi: "rgba(70,45,20,0.3)",
  ink: "#2a2017",
  dim: "#5f5044",
  faint: "#7d6d5a",
  hi: "#2a2017",
  hiInk: "#faf6ee",
  track: "#e2d7c1",
  field: "#fbf7ee",
  green: "#1e6e3f",
  red: "#a8241c",
  yellow: "#7a5800",
  peach: "#9a4718",
  teal: "#176a63",
  kr: "#1c5f88",
  greenBg: "rgba(30,110,63,0.09)",
  redBg: "rgba(168,36,28,0.08)",
  yellowBg: "rgba(122,88,0,0.09)",
  peachBg: "rgba(154,71,24,0.08)",
};

export const PALETTES = { dark, light };

/** The palette for the phone's mode (dark unless the phone says light). */
export function useTheme(): Palette {
  return useColorScheme() === "light" ? light : dark;
}

export const R = { card: 24, tile: 20, pill: 999, field: 16 } as const;

export const deva = "NotoSerifDevanagari_400Regular";
export const devaBold = "NotoSerifDevanagari_600SemiBold";

/** Bhagavad Gītā 6.5, Sārathi's verse (site.toml). Quoted, never written or changed. */
export const SHLOKA = {
  lines: ["उद्धरेदात्मनाऽऽत्मानं नात्मानमवसादयेत् ।", "आत्मैव ह्यात्मनो बन्धुरात्मैव रिपुरात्मनः ॥"],
  meaning:
    "Lift yourself up by your own self; do not let yourself sink. The self alone is the friend of the self, and the self alone its enemy.",
  source: "Bhagavad Gītā 6.5",
};

/** A name in plain letters ("Bhagavad Gītā 2.47" → "Bhagavad Gita 2.47"): the app speaks plain English. */
export function plain(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
