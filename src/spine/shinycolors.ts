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
