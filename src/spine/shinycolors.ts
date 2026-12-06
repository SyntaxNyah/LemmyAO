/**
 * The ShinyColors spine dress-list API and costume URLs.
 *
 * `api.shinycolors.moe` is CORS-enabled and read directly (then cached).
 * The costume files on `cf-static.shinycolors.moe` are NOT CORS-enabled, so
 * they are fetched through the same-origin `/shinycolors/` proxy that the
 * dev server, the demo server and (per docs/SPINE.md) the deployment expose.
 */

import { cachedFetch, type SpineFetchOptions } from "./caching";

export const SHINYCOLORS_API = "https://api.shinycolors.moe/spine";
/** Same-origin proxy path for `https://cf-static.shinycolors.moe/`. */
export const SHINYCOLORS_CDN_PATH = "/shinycolors/";

/** One costume's skeleton/texture directory (e.g. `spine/idols/stand/1040260010/`). */
export interface DressAsset {
  path: string;
  type: string;
}

/** One costume from the dress list; `assets` are its selectable variants. */
export interface DressEntry {
  dressName: string;
  enzaId: string;
  dressType: string;
  assets: DressAsset[];
}

/** The three files every costume directory holds. */
export interface SpineDataUrls {
  json: string;
  atlas: string;
  png: string;
}

/** `dresslistUrl(26)` → the API URL; rejects anything that isn't a number. */
export function dresslistUrl(idolId: number | string): string {
  const id = String(idolId).trim();
  if (!/^\d+$/.test(id)) throw new Error("An idol ID is a number, like 26.");
  return `${SHINYCOLORS_API}/dresslist?idolId=${id}`;
}

/** Makes an API-provided costume path safe to join onto the proxy base. */
function costumePath(path: string): string {
  const cleaned = path.trim().replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..") || !/^[\w./-]+$/.test(cleaned)) {
    throw new Error(`Unusable costume path: ${path}`);
  }
  return cleaned.endsWith("/") ? cleaned : `${cleaned}/`;
}

/** The data URLs for a costume directory, e.g. `spine/idols/stand/1040260010/`. */
export function spineDataUrls(path: string): SpineDataUrls {
  const root = `${SHINYCOLORS_CDN_PATH}${costumePath(path)}`;
  return {
    json: `${root}data.json`,
    atlas: `${root}data.atlas`,
    png: `${root}data.png`,
  };
}

/** "stand_costume" → "Stand costume"; unknown types are shown as-is. */
export function dressLabel(type: string): string {
  const labels: Record<string, string> = {
    cb: "Chibi",
    cb_costume: "Chibi costume",
    stand: "Stand",
    stand_costume: "Stand costume",
    picture_motion: "Picture",
  };
  return labels[type] ?? (type.replace(/_/g, " ") || "Costume");
}

/**
 * Validates and flattens a dress-list response. The API returns one entry per
 * costume, each holding asset groups (idols, awake_idols, support_idols, ...)
 * of `{ path, type }` costumes.
 */
export function parseDresslist(value: unknown): DressEntry[] {
  if (!Array.isArray(value)) throw new Error("The dress list response is not a list.");
  const entries: DressEntry[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (row.exist === false) continue;
    const assets: DressAsset[] = [];
    const groups = row.assets;
    if (groups && typeof groups === "object") {
      for (const group of Object.values(groups as Record<string, unknown>)) {
        if (!Array.isArray(group)) continue;
        for (const item of group) {
          if (!item || typeof item !== "object") continue;
          const asset = item as Record<string, unknown>;
          if (typeof asset.path !== "string") continue;
          assets.push({ path: asset.path, type: String(asset.type ?? "") });
        }
      }
    }
    if (assets.length === 0) continue;
    entries.push({
      dressName: String(row.dressName ?? ""),
      enzaId: String(row.enzaId ?? ""),
      dressType: String(row.dressType ?? ""),
      assets,
    });
  }
  return entries;
}

/** Fetches (cache-first) and parses the dress list for an idol. */
export async function fetchDresslist(
  idolId: number | string,
  options: SpineFetchOptions = {},
): Promise<DressEntry[]> {
  const response = await cachedFetch(dresslistUrl(idolId), options);
  return parseDresslist(await response.json());
}

/** The idol roster, so the UI can offer names instead of raw IDs. */
export const SHINYCOLORS_IDOLLIST = `${SHINYCOLORS_API}/idollist`;

export interface IdolEntry {
  idolId: string;
  name: string;
  nick: string;
}

/** `nick/name`, e.g. `luca/斑鳩ルカ`; falls back to whichever part exists. */
export function idolLabel(idol: Pick<IdolEntry, "nick" | "name">): string {
  const nick = String(idol.nick ?? "").trim();
  const name = String(idol.name ?? "").trim();
  if (nick && name && nick.toLowerCase() !== name.toLowerCase()) return `${nick}/${name}`;
  return name || nick;
}

/** The idol whose nickname (or full name) equals a character folder name. */
export function findIdolByName(idols: readonly IdolEntry[], name: string): IdolEntry | null {
  const wanted = String(name ?? "").trim().toLowerCase();
  if (!wanted) return null;
  return (
    idols.find((idol) => idol.nick.trim().toLowerCase() === wanted) ??
    idols.find((idol) => idol.name.trim().toLowerCase() === wanted) ??
    null
  );
}

/** Validates and normalizes the idol list response. */
export function parseIdollist(value: unknown): IdolEntry[] {
  if (!Array.isArray(value)) throw new Error("The idol list response is not a list.");
  const idols: IdolEntry[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const idolId = String(row.idolId ?? "").trim();
    if (!/^\d+$/.test(idolId)) continue;
    idols.push({
      idolId,
      name: String(row.idolName ?? row.nickName ?? idolId),
      nick: String(row.nickName ?? ""),
    });
  }
  return idols;
}

/** Fetches (cache-first) the idol list. */
export async function fetchIdollist(options: SpineFetchOptions = {}): Promise<IdolEntry[]> {
  const response = await cachedFetch(SHINYCOLORS_IDOLLIST, options);
  return parseIdollist(await response.json());
}

// --- streaming ShinyColors costumes as characters -------------------------

export type ShinyModel =
  /** An enza ID, e.g. `1040260010`: the exact costume. */
  | { kind: "enza"; enzaId: string }
  /** An idol ID, e.g. `26`: that idol's first stand costume. */
  | { kind: "idol"; idolId: string }
  /** A costume folder under /shinycolors/, e.g. `spine/idols/stand/1040260010/`. */
  | { kind: "path"; path: string };

const SHINY_PREFIX = "shinycolors:";

/**
 * Parses a char.ini `model = shinycolors:<...>` spec. Accepts an enza ID
 * (10-digit costume ID), an idol ID (short number), or a costume folder path.
 */
export function parseShinyModel(model: string): ShinyModel | null {
  const value = String(model ?? "").trim();
  if (!value.toLowerCase().startsWith(SHINY_PREFIX)) return null;
  const rest = value.slice(SHINY_PREFIX.length).trim();
  if (!rest) return null;
  if (rest.includes("/")) return { kind: "path", path: rest };
  if (!/^\d+$/.test(rest)) return null;
  return rest.length >= 6 ? { kind: "enza", enzaId: rest } : { kind: "idol", idolId: rest };
}

/** The idol a costume ID belongs to (enza IDs embed it, e.g. 1040**26**0010). */
export function idolIdFromEnzaId(enzaId: string): string | null {
  const digits = String(enzaId ?? "").replace(/\D/g, "");
  if (digits.length < 6) return null;
  const idolId = String(Number(digits.slice(3, 6)));
  return idolId === "0" || !/^\d+$/.test(idolId) ? null : idolId;
}

/** Costume folders to prefer when a spec names more than one candidate. */
const TYPE_PREFERENCE = ["stand", "stand_costume", "cb", "cb_costume"];

export interface ResolvedCostume {
  urls: SpineDataUrls;
  path: string;
  dressName: string;
  type: string;
}

/**
 * Resolves a `shinycolors:` spec to the three data URLs. For enza/idol specs
 * the (cached) dress list is consulted first; the costume files themselves
 * stream through the same-origin proxy and the shared cache.
 */
export async function resolveShinyCostume(
  model: string,
  options: SpineFetchOptions = {},
): Promise<ResolvedCostume> {
  const parsed = parseShinyModel(model);
  if (!parsed) throw new Error(`Not a ShinyColors model: ${model}`);

  if (parsed.kind === "path") {
    return { urls: spineDataUrls(parsed.path), path: parsed.path, dressName: parsed.path, type: "path" };
  }

  const idolId = parsed.kind === "idol" ? parsed.idolId : idolIdFromEnzaId(parsed.enzaId);
  if (!idolId) {
    throw new Error(`Could not work out the idol for ${model}; use shinycolors:spine/idols/... instead.`);
  }
  const entries = await fetchDresslist(idolId, options);
  const candidates = entries.flatMap((entry) =>
    entry.assets.map((asset) => ({ ...asset, dressName: entry.dressName })),
  );
  const matching =
    parsed.kind === "enza"
      ? candidates.filter((asset) => asset.path.includes(`/${parsed.enzaId}/`))
      : candidates;
  if (matching.length === 0) throw new Error(`The dress list has no costume for ${model}.`);

  const rank = (type: string) => {
    const index = TYPE_PREFERENCE.indexOf(type);
    return index === -1 ? TYPE_PREFERENCE.length : index;
  };
  // Stable sort: the earliest costume on the list wins between equal types.
  const best = [...matching].sort((a, b) => rank(a.type) - rank(b.type))[0];
  return {
    urls: spineDataUrls(best.path),
    path: best.path,
    dressName: best.dressName,
    type: best.type,
  };
}
