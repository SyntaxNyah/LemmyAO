/**
 * Trickcal: Chibi Go characters, streamed from Loot & Waifus.
 *
 * The public roster (`/api/trickcal/characters.json`) supplies names and guide
 * metadata. Asset names are derived naively from the API name:
 *
 *   Vivi       -> /Vivi/Vivi.skel.asset, /Vivi/ViviSkin1.skel.asset, ...
 *   Vivi (Divine) -> /Vivi (Divine)/ViviDivine.skel.asset, ...
 *
 * A few exports do not follow that rule. The small override table below is the
 * hand-maintained exception list; anything else that cannot be found shows the
 * "needs fixing" message instead of pretending it loaded.
 *
 * Assets are Spine 4.1 binaries with premultiplied pages and CORS `*`; the PNG
 * is never constructed here because atlas page names are authoritative.
 */

import { cachedFetch, type SpineFetchOptions } from "./caching";

export const TRICKCAL_API = "https://lootandwaifus.com/api/trickcal/characters.json";
export const TRICKCAL_L2D = "https://lootandwaifus.com/l2d/trickcal/";
export const TRICKCAL_DEFAULT_BODY = "Idle_1";
export const TRICKCAL_MAX_SKINS = 8;
export const TRICKCAL_FIX_MESSAGE =
  "This character needs to be fixed. Report it to the maintainer.";

/** The roster fields the client uses from `/api/trickcal/characters.json`. */
export interface TrickcalCharacter {
  id: string;
  name: string;
  krName: string;
  rarity: string;
  role: string;
  element: string;
  damage: string;
  position: string;
  server: string;
  icon: string;
}

/** One selectable costume. `id` is the skeleton stem, which is wire-safe. */
export interface TrickcalSkin {
  id: string;
  label: string;
  stem: string;
}

/** One searchable character in the Live2D tab. */
export interface TrickcalItem {
  character: TrickcalCharacter;
  label: string;
  hint: string;
}

export interface TrickcalPath {
  /** Decoded folder name, e.g. `Vivi (Divine)`. */
  folder: string;
  stem: string;
}

export interface ResolvedTrickcalCostume {
  path: string;
  folder: string;
  skin: TrickcalSkin;
  urls: { skel: string; atlas: string; pma: true };
}

export type TrickcalFetcher = (url: string, init?: RequestInit) => Promise<Response>;

const ID = /^\d+$/;
const STEM = /^[A-Za-z0-9_-]+$/;
const ENCODED_FOLDER = /^(?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})+$/;

interface TrickcalOverride {
  folder?: string;
  skins: readonly { label: string; stem: string }[];
}

/**
 * Current exceptions to the name-based pattern. Keep this list sorted by the
 * API id; names are comments so a future rename is easy to spot.
 */
const OVERRIDES: Record<string, TrickcalOverride> = {
  // Annette's files are misspelled upstream.
  "91": { skins: [
    { label: "Skin 1", stem: "Arnet" },
    { label: "Skin 2", stem: "ArnetSkin1" },
    { label: "Skin 3", stem: "ArnetSkin2" },
  ] },
  // Asia uses an older romanization.
  "47": { skins: [
    { label: "Skin 1", stem: "Eisia" },
    { label: "Skin 2", stem: "EisiaSkin1" },
    { label: "Skin 3", stem: "EisiaSkin2" },
    { label: "Skin 4", stem: "EisiaSkin3" },
  ] },
  // Belita skips Skin 2 upstream.
  "10015": { skins: [
    { label: "Base", stem: "Belita" },
    { label: "Skin 1", stem: "BelitaSkin1" },
    { label: "Skin 2", stem: "BelitaSkin3" },
  ] },
  // Capitalization differs from the API name.
  "10011": { skins: [
    { label: "Base", stem: "BigWood" },
    { label: "Skin 1", stem: "BigWoodSkin1" },
  ] },
  // Caesar's files use the old name Scizor.
  "94": { skins: [
    { label: "Skin 1", stem: "Scizor" },
    { label: "Skin 2", stem: "ScizorSkin1" },
    { label: "Skin 3", stem: "ScizorSkin2" },
  ] },
  // The folder is Ed even though the API name is ED.
  "10068": { folder: "Ed", skins: [
    { label: "Base", stem: "Ed" },
    { label: "Skin 1", stem: "EdSkin1" },
    { label: "Skin 2", stem: "EdSkin2" },
    { label: "Skin 3", stem: "EdSkin3" },
    { label: "Skin 4", stem: "EdSkin4" },
  ] },
  "10053": { skins: [{ label: "Skin 1", stem: "Cuee" }] },
  "10044": { skins: [{ label: "Skin 1", stem: "Lazy" }] },
  "10088": { skins: [
    { label: "Skin 1", stem: "SpeakiMaid" },
    { label: "Skin 2", stem: "SpeakiMaidSkin1" },
    { label: "Skin 3", stem: "SpeakiMaidSkin2" },
    { label: "Skin 4", stem: "SpeakiMaidSkin3" },
  ] },
  // Naia skips Skin 4 upstream.
  "10005": { skins: [
    { label: "Base", stem: "Naia" },
    { label: "Skin 1", stem: "NaiaSkin1" },
    { label: "Skin 2", stem: "NaiaSkin2" },
    { label: "Skin 3", stem: "NaiaSkin3" },
    { label: "Skin 4", stem: "NaiaSkin5" },
  ] },
  "107": { skins: [
    { label: "Skin 1", stem: "Laika" },
    { label: "Skin 2", stem: "LaikaSkin1" },
    { label: "Skin 3", stem: "LaikaSkin2" },
    { label: "Skin 4", stem: "LaikaSkin3" },
  ] },
  "10075": { skins: [
    { label: "Skin 1", stem: "RenewaAwaken" },
    { label: "Skin 2", stem: "RenewaAwakenSkin1" },
    { label: "Skin 3", stem: "RenewaAwakenSkin2" },
    { label: "Skin 4", stem: "RenewaAwakenSkin3" },
  ] },
  "83": { skins: [
    { label: "Skin 1", stem: "Ricota" },
    { label: "Skin 2", stem: "RicotaSkin1" },
    { label: "Skin 3", stem: "RicotaSkin2" },
    { label: "Skin 4", stem: "RicotaSkin3" },
  ] },
  // Rudd skips Skin 2 upstream.
  "10022": { skins: [
    { label: "Skin 1", stem: "Rude" },
    { label: "Skin 2", stem: "RudeSkin1" },
    { label: "Skin 3", stem: "RudeSkin3" },
  ] },
  // Selene's files use Selline and have no base skin.
  "10063": { skins: [
    { label: "Skin 1", stem: "Selline" },
    { label: "Skin 2", stem: "SellineSkin1" },
    { label: "Skin 3", stem: "SellineSkin2" },
    { label: "Skin 4", stem: "SellineSkin3" },
    { label: "Skin 5", stem: "SellineSkin4" },
  ] },
  "10023": { skins: [
    { label: "Skin 1", stem: "Shady" },
    { label: "Skin 2", stem: "ShadySkin1" },
    { label: "Skin 3", stem: "ShadySkin2" },
    { label: "Skin 4", stem: "ShadySkin3" },
  ] },
  "130": { skins: [
    { label: "Skin 1", stem: "ShadyTwisted" },
    { label: "Skin 2", stem: "ShadyTwistedSkin1" },
    { label: "Skin 3", stem: "ShadyTwistedSkin2" },
  ] },
  "79": { skins: [
    { label: "Skin 1", stem: "Suro" },
    { label: "Skin 2", stem: "SuroSkin1" },
    { label: "Skin 3", stem: "SuroSkin2" },
    { label: "Skin 4", stem: "SuroSkin3" },
  ] },
  "10074": { skins: [
    { label: "Skin 1", stem: "KommySwim" },
    { label: "Skin 2", stem: "KommySwimSkin1" },
    { label: "Skin 3", stem: "KommySwimSkin2" },
    { label: "Skin 4", stem: "KommySwimSkin3" },
  ] },
};



function text(value: unknown): string {
  return String(value ?? "").trim();
}

/** Percent-encodes one URL/persona path segment, including parentheses. */
export function encodeTrickcalSegment(value: string): string {
  return encodeURIComponent(text(value)).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** The name with spaces/parentheses removed, used by the variant exports. */
export function trickcalStemName(name: string): string {
  return text(name).replace(/[^A-Za-z0-9_-]/g, "");
}

/** The folder a character's assets live in. Only ED differs from its name. */
export function trickcalFolder(character: TrickcalCharacter): string {
  return OVERRIDES[character.id]?.folder ?? character.name;
}

/**
 * Every skin name we would try for a character. Generic characters follow the
 * source's naming scheme; custom entries come straight from OVERRIDES.
 */
export function trickcalSkinCandidates(character: TrickcalCharacter): TrickcalSkin[] {
  const override = OVERRIDES[character.id];
  if (override) {
    return override.skins.map((skin) => ({ id: skin.stem, label: skin.label, stem: skin.stem }));
  }
  const compact = trickcalStemName(character.name);
  const variant = compact !== character.name;
  const skins: TrickcalSkin[] = [];
  if (variant) {
    if (!compact) return skins;
    skins.push({ id: compact, label: "Skin 1", stem: compact });
    for (let index = 1; index < TRICKCAL_MAX_SKINS; index++) {
      skins.push({
        id: `${compact}Skin${index}`,
        label: `Skin ${index + 1}`,
        stem: `${compact}Skin${index}`,
      });
    }
  } else {
    skins.push({ id: character.name, label: "Base", stem: character.name });
    for (let index = 1; index < TRICKCAL_MAX_SKINS; index++) {
      skins.push({
        id: `${character.name}Skin${index}`,
        label: `Skin ${index}`,
        stem: `${character.name}Skin${index}`,
      });
    }
  }
  return skins;
}

/** The two data files for one folder + stem, with every path segment encoded. */
export function trickcalAssetUrls(
  folder: string,
  stem: string,
): { skel: string; atlas: string } {
  const name = text(folder);
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..") || !STEM.test(stem)) {
    throw new Error(`Bad Trickcal asset: ${folder}/${stem}`);
  }
  const base = `${TRICKCAL_L2D}${encodeTrickcalSegment(name)}/${encodeURIComponent(stem)}`;
  return { skel: `${base}.skel.asset`, atlas: `${base}.atlas.asset` };
}

/** A persona path carrying the exact folder and stem, safe for the MS field. */
export function trickcalPath(folder: string, stem: string): string {
  const name = text(folder);
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..") || !STEM.test(stem)) {
    throw new Error(`Bad Trickcal path: ${folder}/${stem}`);
  }
  return `trickcal/${encodeTrickcalSegment(name)}/${stem}`;
}

/** Parses a Trickcal persona path, or returns null when it is malformed. */
export function parseTrickcalPath(path: string): TrickcalPath | null {
  const match = /^trickcal\/([^/]+)\/([A-Za-z0-9_-]+)$/.exec(text(path));
  if (!match || !ENCODED_FOLDER.test(match[1])) return null;
  let folder: string;
  try {
    folder = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (!folder || folder.includes("/") || folder.includes("\\") || folder.includes("..")) return null;
  return { folder, stem: match[2] };
}

export function isTrickcalPath(path: string): boolean {
  return text(path).startsWith("trickcal/");
}

/**
 * Resolves a persona path into its data URLs. AO lowercases the emote field on
 * the wire, so the API roster is consulted to recover the folder/stem casing
 * before the case-sensitive asset host is asked for a file.
 */
export async function resolveTrickcalCostume(
  path: string,
  characters?: readonly TrickcalCharacter[],
): Promise<ResolvedTrickcalCostume> {
  const target = parseTrickcalPath(path);
  if (!target) throw new Error(`Not a Trickcal costume: ${path}`);
  const roster = characters ?? (await fetchTrickcalCharacters());
  const model = roster.find(
    (entry) => trickcalFolder(entry).toLowerCase() === target.folder.toLowerCase(),
  );
  const skin = model
    ? trickcalSkinCandidates(model).find(
      (entry) => entry.stem.toLowerCase() === target.stem.toLowerCase(),
    )
    : undefined;
  if (!model || !skin) throw new Error(`Unknown Trickcal costume: ${path}`);
  const folder = trickcalFolder(model);
  return {
    path: trickcalPath(folder, skin.stem),
    folder,
    skin,
    urls: { ...trickcalAssetUrls(folder, skin.stem), pma: true },
  };
}

/**
 * Finds the skins that actually exist. Generic characters are probed with
 * HEAD requests until the first miss; the source supports HEAD and sends CORS
 * `*`, so this is cheap and does not download the skeletons. Hardcoded
 * exceptions already know their complete list and are not probed.
 */
export async function probeTrickcalSkins(
  character: TrickcalCharacter,
  fetcher: TrickcalFetcher = fetch,
): Promise<TrickcalSkin[]> {
  const candidates = trickcalSkinCandidates(character);
  if (OVERRIDES[character.id]) return candidates;
  const folder = trickcalFolder(character);
  const found: TrickcalSkin[] = [];
  for (const skin of candidates) {
    const { skel } = trickcalAssetUrls(folder, skin.stem);
    try {
      const response = await fetcher(skel, { method: "HEAD" });
      if (!response.ok) break;
    } catch {
      break;
    }
    found.push(skin);
  }
  return found;
}

/** The visible error for a Trickcal character that could not be resolved. */
export function trickcalNeedsFixMessage(
  character: TrickcalCharacter | null | undefined,
  reason = "the model files could not be found",
): string {
  const who = character ? ` (${character.name} #${character.id})` : "";
  return `${TRICKCAL_FIX_MESSAGE}${who} ${reason}`;
}


/** Validates the API roster, dropping malformed entries and duplicate ids. */
export function parseTrickcalCharacters(value: unknown): TrickcalCharacter[] {
  if (!Array.isArray(value)) throw new Error("The Trickcal character list is not a list.");
  const seen = new Set<string>();
  const characters: TrickcalCharacter[] = [];
  for (const raw of value) {
    const entry = (raw ?? {}) as Record<string, unknown>;
    const id = text(entry.id);
    const name = text(entry.name);
    if (!ID.test(id) || !name || seen.has(id)) continue;
    seen.add(id);
    characters.push({
      id,
      name,
      krName: text(entry.kr_name),
      rarity: text(entry.rarity),
      role: text(entry.role),
      element: text(entry.element),
      damage: text(entry.damage),
      position: text(entry.position),
      server: text(entry.server),
      icon: text(entry.icon),
    });
  }
  return characters;
}

let roster: Promise<TrickcalCharacter[]> | null = null;

/** The (cache-first) roster: one request per session, retried on failure. */
export function fetchTrickcalCharacters(options: SpineFetchOptions = {}): Promise<TrickcalCharacter[]> {
  if (!roster) {
    roster = (async () => {
      const response = await cachedFetch(TRICKCAL_API, options);
      if (!response.ok) throw new Error(`Could not load ${TRICKCAL_API} (HTTP ${response.status})`);
      return parseTrickcalCharacters((await response.json()) as unknown);
    })();
    roster.catch(() => {
      roster = null;
    });
  }
  return roster;
}

function characterHint(character: TrickcalCharacter): string {
  return [`#${character.id}`, character.rarity, character.position, character.damage]
    .filter(Boolean)
    .join(" - ");
}

/**
 * The characters matching `query`, sorted by name and capped at `limit`.
 * The API is the roster; there is no local character map.
 */
export function trickcalItems(
  characters: readonly TrickcalCharacter[],
  query = "",
  limit = 50,
): TrickcalItem[] {
  const wanted = query.trim().toLowerCase();
  const found: TrickcalItem[] = [];
  for (const character of characters) {
    if (
      wanted &&
      !character.name.toLowerCase().includes(wanted) &&
      !character.krName.toLowerCase().includes(wanted) &&
      !character.id.includes(wanted)
    ) {
      continue;
    }
    found.push({ character, label: character.name, hint: characterHint(character) });
  }
  found.sort((a, b) => a.label.localeCompare(b.label));
  return found.slice(0, limit);
}

/** Finds a roster entry by exact (case-insensitive) name or Korean name. */
export function findTrickcalByName(
  characters: readonly TrickcalCharacter[],
  name: string,
): TrickcalCharacter | null {
  const wanted = text(name).toLowerCase();
  if (!wanted) return null;
  return (
    characters.find((character) => character.name.toLowerCase() === wanted) ??
    characters.find((character) => character.krName.toLowerCase() === wanted) ??
    null
  );
}

