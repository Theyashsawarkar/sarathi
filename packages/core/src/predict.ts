export interface PlannedItem {
  status: string;
}

/**
 * Predictability: the share of planned karma that happened as planned
 * (done; not skipped, moved or left pending), 0..100, or null with nothing planned.
 */
export function predictability(items: PlannedItem[]): number | null {
  if (items.length === 0) return null;
  const done = items.filter((i) => i.status === "done").length;
  return Math.round((done / items.length) * 100);
}
