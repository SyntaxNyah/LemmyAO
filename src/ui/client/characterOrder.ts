export interface CharacterChoice {
  id: number;
  name: string;
  taken: boolean;
  favourite: boolean;
  /** Position in the stored favourites list; the pinned group keeps this order. */
  favouriteOrder?: number;
  current: boolean;
}

/**
 * Current character first, so the one you just got (including from /randomchar)
 * is easy to favorite, then favorites in the order they were starred, then
 * roster order. Favourites don't move when the server reorders its roster.
 */
export function orderCharacters(choices: readonly CharacterChoice[]): CharacterChoice[] {
  const favouriteRank = (choice: CharacterChoice) => choice.favouriteOrder ?? Number.MAX_SAFE_INTEGER;
  return [...choices].sort(
    (a, b) =>
      Number(b.current) - Number(a.current) ||
      Number(b.favourite) - Number(a.favourite) ||
      favouriteRank(a) - favouriteRank(b) ||
      a.id - b.id,
  );
}