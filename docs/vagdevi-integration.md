# Vāgdevī ⇄ Sārathi (a proposal for Vāgdevī)

Sārathi reads the user's reading from Vāgdevī (the phone book reader) over
ekatva, and sends book suggestions back. This is what Vāgdevī offers today,
what Sārathi already does with it, and what Vāgdevī should add. Nothing here
has been changed in the Vāgdevī repo.

## Today (Vāgdevī manifest version 1)

`apps/mobile/src/core/ekatva.ts` answers:

| Method | Gives |
|---|---|
| `books` | `[{ id, title, kind, read }]` (read = percent) for books on the shelf |
| `reading` | `{ id, title, page, total, read }` for the last book read, or null |
| `addBook` | puts a file on the shelf |

Sārathi calls `phone:vagdevi books` and `reading` each night at 21:00
(`booksSyncAt`), on `sarathi books sync`, and from the dashboard. A call from
Sārathi to a different app is an ekatva route: the user allows it once
(Darpaṇa or the phone). With only these two methods Sārathi gets the shelf,
percentages, and the current book's page, so pages a day are measured only
for the current book, from nightly page snapshots.

## Proposed additions (manifest version 2)

| Method | Input | Answer | Why |
|---|---|---|---|
| `books` (extend) | – | add `author`, `page`, `total`, `state: reading/finished/dropped`, `lastReadAt` | progress for every book, finished/dropped without guessing |
| `readingLog` | `{ since: "YYYY-MM-DD" }` | `[{ bookId, day, pages, minutes }]` | pages a day and pace for every book, even read offline |
| `highlights` | `{ since: "YYYY-MM-DD" }` | `[{ bookId, text, note?, at }]` | book talks use them; shown in Vidyā |
| `suggest` | `{ title, author, why, from: "Sārathi suggests" }` | `{ ok }` | a "Sārathi suggests" shelf (title + why; no file, the user gets the book) |

Mark `readingLog` and `highlights` `log: false` (read often), `suggest`
`risk: "low"`.

Sārathi already calls `readingLog`, `highlights` and `suggest` and quietly
skips them while Vāgdevī answers "doesn't answer … yet".

### Push instead of pull (optional, better)

Vāgdevī can also send ekatva **events** as things happen, kept up to a day
when the laptop is away (`keep`): `vagdevi` + `progress` / `highlight` /
`finished` / `dropped` with the data in docs/emit.md. The phone feature would
need to store those as `events` (source `vagdevi`; not done yet); the books
sync already folds such events in.
Or POST the same shape as one snapshot to `/api/books/import`:

```json
{ "books": [{ "id": "b1", "title": "…", "author": "…", "page": 120, "total": 300, "state": "reading" }],
  "reading": { "id": "b1", "title": "…", "page": 120, "total": 300 },
  "log": [{ "bookId": "b1", "day": "2026-11-30", "pages": 24, "minutes": 35 }],
  "highlights": [{ "bookId": "b1", "text": "…", "note": "…", "at": "2026-11-30T21:10:00+05:30" }] }
```

## In Sārathi

- `books` (status: suggested, reading, finished, dropped, shelf), `highlights`
  (deduped by text per book), metrics `book_page` (position snapshots) and
  `pages_read` (one a day).
- Reading karma: the planner gets the pace and the aim (`readingPagesPerDay`,
  20 by default).
- Book talks in Saṃvāda every fifth of a book and at the end, with the
  highlights; `book_talk` records one.
- The phone feature owns Sārathi's ekatva connection; when it calls
  `setPhoneCaller((c) => app.call(c))` (exported from `features/books.ts`), the
  calls go through it. Until then they go through the `ekatva apps call` CLI.
