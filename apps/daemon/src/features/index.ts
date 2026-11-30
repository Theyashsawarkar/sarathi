/** Every feature the daemon runs. Each lives in its own file. */
import { books } from "./books.js";
import { calendar } from "./calendar.js";
import { career } from "./career.js";
import { darsana } from "./darsana.js";
import { dash } from "./dash.js";
import { emit } from "./emit.js";
import { food } from "./food.js";
import { gym } from "./gym.js";
import { kundali } from "./kundali.js";
import { phone } from "./phone.js";
import { product } from "./product.js";
import { rhythm } from "./rhythm.js";
import { style } from "./style.js";
import type { Ctx, Feature } from "./types.js";
import { voice } from "./voice.js";

export const FEATURES: Feature[] = [
  phone,
  voice,
  style,
  darsana,
  food,
  gym,
  calendar,
  rhythm,
  kundali,
  career,
  books,
  emit,
  product,
  dash,
];

/** Every feature's few lines for the prompts, for a day. */
export async function featureContext(ctx: Ctx, day: string): Promise<string> {
  const parts = await Promise.all(
    FEATURES.map(async (f) => {
      try {
        const t = await f.context?.(ctx, day);
        return t ? `${f.name.toUpperCase()}:\n${t}` : null;
      } catch {
        return null;
      }
    }),
  );
  return parts.filter(Boolean).join("\n\n");
}
