/**
 * Memory search: Postgres full-text search over Saṃvāda's messages and what
 * Sārathi learnt (profile_facts). English stemming or'd with the
 * 'simple' configuration (the user writes English, Hinglish and Sanskrit words),
 * ranked, with a highlighted snippet; when the words are only parts of
 * words, every word is matched as a substring instead.
 *
 * No index yet (a sequential scan is fast at one person's size). Later:
 * a GIN index on to_tsvector('simple', content) and, for meaning rather
 * than words, pgvector embeddings (the extension is installed in the real
 * database: `create extension vector` done).
 */
import { messages, profileFacts } from "@sarathi/db";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Ctx } from "../types.js";

export interface Hit {
  kind: "message" | "fact";
  id: number;
  /** message: user/sarathi/system; fact: its area/key */
  label: string;
  text: string;
  /** with «» around the matched words */
  snippet: string;
  at: string;
  rank: number;
}

const likeOf = (w: string) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function memorySearch(ctx: Ctx, q: string, limit = 30): Promise<Hit[]> {
  const query = q.trim().slice(0, 300);
  if (!query) return [];
  const u = await ctx.store.user();
  const n = Math.max(1, Math.min(200, limit));
  // English stems ("mornings" finds "morning"); 'simple' keeps words English would drop or mangle.
  const tsq = sql`websearch_to_tsquery('english', ${query})`;
  const tsqS = sql`websearch_to_tsquery('simple', ${query})`;
  const head = (col: unknown) =>
    sql<string>`ts_headline('english', ${col}, ${tsq}, 'StartSel=«,StopSel=»,MaxWords=30,MinWords=12,MaxFragments=2')`;
  const both = (text: unknown) => ({
    rank: sql<number>`ts_rank(to_tsvector('english', ${text}), ${tsq}) + ts_rank(to_tsvector('simple', ${text}), ${tsqS})`,
    hit: sql`(to_tsvector('english', ${text}) @@ ${tsq} or to_tsvector('simple', ${text}) @@ ${tsqS})`,
  });

  const msgDoc = both(messages.content);
  let msgs = await ctx.store.db
    .select({
      id: messages.id,
      role: messages.role,
      content: messages.content,
      at: messages.createdAt,
      rank: msgDoc.rank,
      snippet: head(messages.content),
    })
    .from(messages)
    .where(and(eq(messages.userId, u.id), msgDoc.hit))
    .orderBy(sql`5 desc`, desc(messages.id))
    .limit(n);
  const factText = sql`${profileFacts.area} || ' ' || ${profileFacts.key} || ' ' || ${profileFacts.value}`;
  const factDoc = both(factText);
  let facts = await ctx.store.db
    .select({
      id: profileFacts.id,
      area: profileFacts.area,
      key: profileFacts.key,
      value: profileFacts.value,
      at: profileFacts.createdAt,
      rank: factDoc.rank,
      snippet: head(profileFacts.value),
    })
    .from(profileFacts)
    .where(and(eq(profileFacts.userId, u.id), isNull(profileFacts.supersededAt), factDoc.hit))
    .orderBy(sql`6 desc`, desc(profileFacts.id))
    .limit(n);

  // Parts of words ("postgr", "kuruk"): every word as a substring, any order.
  if (!msgs.length && !facts.length) {
    const ws = query
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 8);
    if (ws.length) {
      msgs = await ctx.store.db
        .select({
          id: messages.id,
          role: messages.role,
          content: messages.content,
          at: messages.createdAt,
          rank: sql<number>`0.01::real`,
          snippet: sql<string>`left(${messages.content}, 240)`,
        })
        .from(messages)
        .where(
          and(
            eq(messages.userId, u.id),
            ...ws.map((w) => sql`${messages.content} ilike ${likeOf(w)}`),
          ),
        )
        .orderBy(desc(messages.id))
        .limit(n);
      facts = await ctx.store.db
        .select({
          id: profileFacts.id,
          area: profileFacts.area,
          key: profileFacts.key,
          value: profileFacts.value,
          at: profileFacts.createdAt,
          rank: sql<number>`0.01::real`,
          snippet: profileFacts.value,
        })
        .from(profileFacts)
        .where(
          and(
            eq(profileFacts.userId, u.id),
            isNull(profileFacts.supersededAt),
            ...ws.map((w) => sql`${factText} ilike ${likeOf(w)}`),
          ),
        )
        .orderBy(desc(profileFacts.id))
        .limit(n);
    }
  }
  const hits: Hit[] = [
    ...msgs.map((m) => ({
      kind: "message" as const,
      id: m.id,
      label: m.role,
      text: m.content,
      snippet: m.snippet,
      at: new Date(m.at).toISOString(),
      rank: Number(m.rank),
    })),
    ...facts.map((f) => ({
      kind: "fact" as const,
      id: f.id,
      label: `${f.area}/${f.key}`,
      text: f.value,
      snippet: f.snippet,
      at: new Date(f.at).toISOString(),
      rank: Number(f.rank) * 1.5, // a fact is denser than a message
    })),
  ];
  return hits
    .sort((a, b) => b.rank - a.rank || b.at.localeCompare(a.at) || a.id - b.id)
    .slice(0, n);
}
