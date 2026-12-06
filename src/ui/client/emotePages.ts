/** One page of emote buttons, as a half-open [start, end) range of the list. */
export interface EmotePageBounds {
  /** First emote index on the page. */
  start: number;
  /** One past the last emote index on the page. */
  end: number;
  /** The page actually shown, clamped to the available pages. */
  page: number;
  /** Total pages; at least 1, so an empty list still has a page. */
  count: number;
}

const pageWidth = (pageSize: number) => Math.max(1, Math.floor(pageSize));

/** How many pages `total` emotes make with `pageSize` per page; at least 1. */
export function emotePageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / pageWidth(pageSize)));
}

/** The page showing the emote at `index`; negative indexes sit on page 0. */
export function emotePageOf(index: number, pageSize: number): number {
  return Math.floor(Math.max(0, index) / pageWidth(pageSize));
}

/** The slice of emotes to render, with the page clamped into range. */
export function emotePageBounds(total: number, pageSize: number, page: number): EmotePageBounds {
  const count = emotePageCount(total, pageSize);
  const clamped = Math.min(count - 1, Math.max(0, Math.floor(page)));
  const start = clamped * pageWidth(pageSize);
  return { start, end: Math.min(Math.max(0, total), start + pageWidth(pageSize)), page: clamped, count };
}
