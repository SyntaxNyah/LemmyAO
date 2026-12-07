/**
 * Arknights costumes, streamed from the Ark-Models database
 * (https://github.com/isHarryh/Ark-Models).
 *
 * One manifest (`models_data.json`) lists every model, grouped by type:
 * operators' building chibis (defaults and skins), enemy battle models, and
 * the animated E2 illustrations. The files are Spine 3.8 binaries hosted on
 * GitHub (raw.githubusercontent.com / jsDelivr), both CORS `*`, so they stream
 * through the same cache-first fetcher as the other spine sources.
 *
 * Folder names can carry `#` (skin/illustration variants, e.g.
 * `002_amiya_epoque#4`), so every URL segment is percent-encoded.
 */

import { cachedFetch, type SpineFetchOptions } from "./caching";

export const ARK_MODELS = "https://raw.githubusercontent.com/isHarryh/Ark-Models/main/";
export const ARK_MANIFEST = `${ARK_MODELS}models_data.json`;

/** The manifest's three model families. */
export type ArkModelType = "Operator" | "Enemy" | "DynIllust";

/** The tabs the Live2D panel shows for Arknights. */
export type ArkCategoryId = "operator" | "enemy" | "illust";

/** Sub-filters within a category. */
export type ArkSubId = "all" | "default" | "skins" | "normal" | "elite" | "boss";

export interface ArkAssetList {
  ".skel"?: string;
  ".atlas"?: string;
  ".png"?: string;
}

/** One model in the manifest. */
export interface ArkEntry {
  assetId: string;
  type: ArkModelType;
  /** `BuildingDefault` / `BuildingSkin` for operators, null otherwise. */
  style: string | null;
  /** Chinese display name. */
  name: string;
  /** English appellation (may be empty for enemies). */
  appellation: string;
  skinGroupId: string;
  skinGroupName: string;
  sortTags: string[];
  assetList: ArkAssetList;
}

export interface ArkManifest {
  storageDirectory: Record<ArkModelType, string>;
  data: Record<string, ArkEntry>;
}

export const ARK_CATEGORIES: readonly { id: ArkCategoryId; label: string }[] = [
  { id: "operator", label: "Operators" },
  { id: "enemy", label: "Enemies" },
  { id: "illust", label: "Illustrations" },
];

export const ARK_SUBCATEGORIES: Record<ArkCategoryId, readonly { id: ArkSubId; label: string }[]> = {
  operator: [
    { id: "all", label: "All" },
    { id: "default", label: "Defaults" },
    { id: "skins", label: "Skins" },
  ],
  enemy: [
    { id: "all", label: "All" },
    { id: "normal", label: "Normal" },
    { id: "elite", label: "Elite" },
    { id: "boss", label: "Boss" },
  ],
  illust: [],
};

const MODEL_TYPES: readonly ArkModelType[] = ["Operator", "Enemy", "DynIllust"];
/** Folder names are single path segments; `#` marks skin/illustration variants. */
const FOLDER = /^[A-Za-z0-9_#.-]+$/;

/** The tab category a manifest entry belongs to. */
export function arkCategoryOf(entry: ArkEntry): ArkCategoryId {
  return entry.type === "Enemy" ? "enemy" : entry.type === "DynIllust" ? "illust" : "operator";
}

/** The sub-filter that best matches an entry (reopening a saved persona). */
export function arkSubForEntry(entry: ArkEntry): ArkSubId {
  if (entry.type === "Operator") return entry.style === "BuildingSkin" ? "skins" : "default";
  if (entry.type === "Enemy") {
    if (entry.sortTags.includes("EnemyBoss")) return "boss";
    if (entry.sortTags.includes("EnemyElite")) return "elite";
    if (entry.sortTags.includes("EnemyNormal")) return "normal";
  }
  return "all";
}

/** The display label for a model: appellation, plus its skin/tier. */
export function arkLabel(entry: ArkEntry): string {
  const base = entry.appellation.trim() || entry.name.trim() || entry.assetId;
  if (entry.type === "DynIllust") return `${base} (illustration)`;
  if (entry.type === "Operator" && entry.style === "BuildingSkin") {
    const skin =
      entry.skinGroupId && entry.skinGroupId.toUpperCase() !== "DEFAULT"
        ? entry.skinGroupName || entry.skinGroupId
        : "";
    return skin ? `${base} - ${skin}` : `${base} - skin`;
  }
  if (entry.type === "Enemy") {
    const tier = entry.sortTags.includes("EnemyBoss")
      ? "Boss"
      : entry.sortTags.includes("EnemyElite")
        ? "Elite"
        : "";
    return tier ? `${base} [${tier}]` : base;
  }
  return base;
}

/** Flattens and validates the manifest, dropping entries we cannot render. */
export function parseArkManifest(value: unknown): ArkManifest {
  const record = value as
    | { storageDirectory?: Record<string, unknown>; data?: Record<string, unknown> }
    | null;
  const storageDirectory = {} as Record<ArkModelType, string>;
  for (const type of MODEL_TYPES) {
    const directory = String(record?.storageDirectory?.[type] ?? "").trim();
    if (directory) storageDirectory[type] = directory;
  }
  const data: Record<string, ArkEntry> = {};
  for (const [folder, raw] of Object.entries(record?.data ?? {})) {
    if (!FOLDER.test(folder)) continue;
    const entry = raw as Partial<ArkEntry> | null;
    const type = entry?.type as ArkModelType | undefined;
    if (!type || !MODEL_TYPES.includes(type) || !storageDirectory[type]) continue;
    const assets = (entry?.assetList ?? {}) as Record<string, unknown>;
    const skel = String(assets[".skel"] ?? "").trim();
    const atlas = String(assets[".atlas"] ?? "").trim();
    if (!skel || !atlas) continue;
    data[folder] = {
      assetId: String(entry?.assetId ?? folder),
      type,
      style: entry?.style ? String(entry.style) : null,
      name: String(entry?.name ?? ""),
      appellation: String(entry?.appellation ?? ""),
      skinGroupId: String(entry?.skinGroupId ?? ""),
      skinGroupName: String(entry?.skinGroupName ?? ""),
      sortTags: Array.isArray(entry?.sortTags) ? entry.sortTags.map(String) : [],
      assetList: {
        ".skel": skel,
        ".atlas": atlas,
        ".png": assets[".png"] ? String(assets[".png"]) : undefined,
      },
    };
  }
  return { storageDirectory, data };
}

let manifest: Promise<ArkManifest> | null = null;

/** The (cache-first) Ark-Models manifest: one request per session, retried on failure. */
export function fetchArkManifest(options: SpineFetchOptions = {}): Promise<ArkManifest> {
  if (!manifest) {
    manifest = (async () => {
      const response = await cachedFetch(ARK_MANIFEST, {
        cacheStorage: options.cacheStorage,
        fetch: options.fetch,
      });
      if (!response.ok) throw new Error(`Could not load ${ARK_MANIFEST} (HTTP ${response.status}).`);
      return parseArkManifest(JSON.parse(await response.text()) as unknown);
    })();
    manifest.catch(() => {
      manifest = null;
    });
  }
  return manifest;
}

/** The skeleton and atlas URLs for a model, every segment percent-encoded. */
export function arkUrls(
  folder: string,
  entry: ArkEntry,
  storage: ArkManifest["storageDirectory"],
): { skel: string; atlas: string } {
  const directory = storage[entry.type];
  const skel = entry.assetList[".skel"] ?? "";
  const atlas = entry.assetList[".atlas"] ?? "";
  if (!directory || !skel || !atlas) throw new Error(`Incomplete Arknights model data for ${folder}.`);
  const base = `${ARK_MODELS}${encodeURIComponent(directory)}/${encodeURIComponent(folder)}/`;
  return { skel: base + encodeURIComponent(skel), atlas: base + encodeURIComponent(atlas) };
}

/** The persona path for a model folder. `#` becomes `~`: AO's MS packet uses
 * `#` as its field separator, so it can never travel on the wire. */
export function arknightsPath(folder: string): string {
  return `arknights/${folder.replace(/#/g, "~")}`;
}

/** The model folder a persona path names, or null when it is not one. */
export function arkFolderFromPath(path: string): string | null {
  const value = String(path ?? "").trim().replace(/^\/+/, "");
  if (!value.startsWith("arknights/")) return null;
  const wire = value.slice("arknights/".length);
  if (!/^[A-Za-z0-9_~.-]+$/.test(wire)) return null;
  const folder = wire.replace(/~/g, "#");
  return FOLDER.test(folder) ? folder : null;
}

/** Resolves a persona path into its manifest entry and data URLs. */
export async function resolveArkCostume(
  path: string,
  options: SpineFetchOptions = {},
): Promise<{ path: string; entry: ArkEntry; urls: { skel: string; atlas: string } }> {
  const folder = arkFolderFromPath(path);
  if (!folder) throw new Error(`Not an Arknights costume path: ${path}`);
  const catalog = await fetchArkManifest(options);
  const entry = catalog.data[folder];
  if (!entry) throw new Error(`Unknown Arknights model: ${folder}`);
  return { path: arknightsPath(folder), entry, urls: arkUrls(folder, entry, catalog.storageDirectory) };
}

/** One searchable model, labelled for the picker. */
export interface ArkItem {
  folder: string;
  entry: ArkEntry;
  label: string;
  hint: string;
}

function matchesSub(entry: ArkEntry, sub: ArkSubId): boolean {
  if (sub === "all") return true;
  if (sub === "default" || sub === "skins") {
    const skin = entry.style === "BuildingSkin";
    return sub === "skins" ? skin : !skin;
  }
  const tag = sub === "normal" ? "EnemyNormal" : sub === "elite" ? "EnemyElite" : "EnemyBoss";
  return entry.sortTags.includes(tag);
}

/**
 * The models in one category/subcategory matching `query`, sorted by label and
 * capped at `limit` (the picker only renders the first few dozen).
 */
export function arkItems(
  catalog: ArkManifest,
  category: ArkCategoryId,
  sub: ArkSubId,
  query = "",
  limit = 50,
): ArkItem[] {
  const wanted = query.trim().toLowerCase();
  const found: ArkItem[] = [];
  for (const [folder, entry] of Object.entries(catalog.data)) {
    if (arkCategoryOf(entry) !== category || !matchesSub(entry, sub)) continue;
    const label = arkLabel(entry);
    if (
      wanted &&
      !label.toLowerCase().includes(wanted) &&
      !entry.name.toLowerCase().includes(wanted) &&
      !entry.appellation.toLowerCase().includes(wanted) &&
      !folder.toLowerCase().includes(wanted)
    ) {
      continue;
    }
    found.push({ folder, entry, label, hint: folder });
  }
  found.sort((a, b) => a.label.localeCompare(b.label));
  return found.slice(0, limit);
}
