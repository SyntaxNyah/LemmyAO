/**
 * Counter:Side costumes, streamed from the community Asset_spine archive
 * (https://github.com/terabraincs/Asset_spine).
 *
 * `spine/manifest.json` lists every model with its own JSON/atlas URLs:
 * employees (combat, SD), full illustrations, trophies, effects and event UI.
 * The skeletons are Spine **3.7 JSON**, parsed by the bundled 3.7 runtime, and
 * every file lives on raw.githubusercontent.com (CORS `*`), so no proxy is
 * needed. The repository is far past jsDelivr's size limit, so raw GitHub is
 * the host.
 */

import { cachedFetch, type SpineFetchOptions } from "./caching";

export const CS_BASE = "https://raw.githubusercontent.com/terabraincs/Asset_spine/main";
export const CS_MANIFEST = `${CS_BASE}/spine/manifest.json`;

/** One Counter:Side model from the archive's manifest. */
export interface CsModel {
  id: string;
  name: string;
  displayName: string;
  category: string;
  categories: string[];
  bundle: string;
  variant: string;
  jsonUrl: string;
  atlasUrl: string;
  textureUrl: string;
}

export interface CsManifest {
  spineVersion: string;
  count: number;
  categories: { id: string; label: string; count: number }[];
  models: CsModel[];
}

/** The four picker groups (the manifest has 13 flat categories). */
export type CsGroupId = "employees" | "illustrations" | "trophies" | "fx";

export const CS_GROUPS: readonly { id: CsGroupId; label: string }[] = [
  { id: "employees", label: "Employees" },
  { id: "illustrations", label: "Illustrations" },
  { id: "trophies", label: "Trophies" },
  { id: "fx", label: "Effects & UI" },
];

export const CS_GROUP_CATEGORIES: Record<CsGroupId, readonly string[]> = {
  employees: ["combat", "sd", "other_combat", "other_sd"],
  illustrations: ["illustration", "operator_illustration", "other_illustration"],
  trophies: ["skill_trophy", "decorative_trophy", "unit_sd_trophy_illustration", "unit_sd_trophy_sd"],
  fx: ["fx", "ui_event"],
};

/** English labels for the archive's categories (its own labels are Korean). */
export const CS_CATEGORY_LABELS: Record<string, string> = {
  combat: "Combat",
  sd: "SD",
  other_combat: "Other combat",
  other_sd: "Other SD",
  illustration: "Illustration",
  operator_illustration: "Operator illustration",
  other_illustration: "Other illustration",
  skill_trophy: "Skill trophy",
  decorative_trophy: "Decorative trophy",
  unit_sd_trophy_illustration: "Unit trophy (illustration)",
  unit_sd_trophy_sd: "Unit trophy (SD)",
  fx: "Effects",
  ui_event: "Event UI",
};

/** Bundle/variant names are single path segments. */
const SEGMENT = /^[A-Za-z0-9_-]+$/;

export function csCategoryLabel(id: string): string {
  return CS_CATEGORY_LABELS[id] ?? id;
}

/** The picker group a category belongs to. */
export function csGroupOf(category: string): CsGroupId {
  for (const group of CS_GROUPS) {
    if (CS_GROUP_CATEGORIES[group.id].includes(category)) return group.id;
  }
  return "employees";
}

/** Flattens and validates the manifest, dropping unrenderable entries. */
export function parseCsManifest(value: unknown): CsManifest {
  const record = value as
    | { spineVersion?: unknown; count?: unknown; categories?: unknown; models?: unknown }
    | null;
  const categories: CsManifest["categories"] = [];
  for (const raw of Array.isArray(record?.categories) ? record.categories : []) {
    const entry = raw as { id?: unknown; label?: unknown; count?: unknown } | null;
    const id = String(entry?.id ?? "").trim();
    if (!id) continue;
    categories.push({ id, label: String(entry?.label ?? ""), count: Number(entry?.count ?? 0) || 0 });
  }
  const models: CsModel[] = [];
  for (const raw of Array.isArray(record?.models) ? record.models : []) {
    const entry = raw as Partial<CsModel> | null;
    const bundle = String(entry?.bundle ?? "").trim();
    const variant = String(entry?.variant ?? "").trim();
    const category = String(entry?.category ?? "").trim();
    const jsonUrl = String(entry?.jsonUrl ?? "").trim();
    const atlasUrl = String(entry?.atlasUrl ?? "").trim();
    if (!SEGMENT.test(bundle) || !SEGMENT.test(variant) || !category) continue;
    if (!jsonUrl.startsWith("/") || !atlasUrl.startsWith("/")) continue;
    models.push({
      id: String(entry?.id ?? `${bundle}/${variant}`),
      name: String(entry?.name ?? variant),
      displayName: String(entry?.displayName ?? "") || String(entry?.name ?? variant),
      category,
      categories: Array.isArray(entry?.categories) ? entry.categories.map(String) : [category],
      bundle,
      variant,
      jsonUrl,
      atlasUrl,
      textureUrl: String(entry?.textureUrl ?? ""),
    });
  }
  return {
    spineVersion: String(record?.spineVersion ?? ""),
    count: Number(record?.count ?? models.length) || models.length,
    categories,
    models,
  };
}

let manifest: Promise<CsManifest> | null = null;

/** The (cache-first) Counter:Side manifest: one request per session, retried on failure. */
export function fetchCsManifest(options: SpineFetchOptions = {}): Promise<CsManifest> {
  if (!manifest) {
    manifest = (async () => {
      const response = await cachedFetch(CS_MANIFEST, {
        cacheStorage: options.cacheStorage,
        fetch: options.fetch,
      });
      if (!response.ok) throw new Error(`Could not load ${CS_MANIFEST} (HTTP ${response.status}).`);
      return parseCsManifest(JSON.parse(await response.text()) as unknown);
    })();
    manifest.catch(() => {
      manifest = null;
    });
  }
  return manifest;
}

/** The persona path for a model: `counter/<bundle>/<variant>`. */
export function counterPath(bundle: string, variant: string): string {
  return `counter/${bundle}/${variant}`;
}

/** The bundle/variant a persona path names, or null when it is not one. */
export function counterTargetFromPath(path: string): { bundle: string; variant: string } | null {
  const value = String(path ?? "").trim().replace(/^\/+/, "");
  const parts = value.split("/");
  if (parts.length !== 3 || parts[0] !== "counter") return null;
  const [, bundle, variant] = parts;
  return SEGMENT.test(bundle) && SEGMENT.test(variant) ? { bundle, variant } : null;
}

/** The JSON skeleton and atlas URLs for a model on raw GitHub. */
export function counterUrls(model: CsModel): { json: string; atlas: string } {
  if (!model.jsonUrl.startsWith("/") || !model.atlasUrl.startsWith("/")) {
    throw new Error(`Incomplete Counter:Side model data for ${model.bundle}/${model.variant}.`);
  }
  return { json: CS_BASE + model.jsonUrl, atlas: CS_BASE + model.atlasUrl };
}

/** Finds a model by bundle/variant, case-insensitively (AO lowercases emotes). */
export function csModelFor(
  catalog: CsManifest,
  bundle: string,
  variant: string,
): CsModel | undefined {
  const wanted = `${bundle}/${variant}`.toLowerCase();
  return catalog.models.find((entry) => `${entry.bundle}/${entry.variant}`.toLowerCase() === wanted);
}

/** Resolves a persona path into its manifest model and data URLs. */
export async function resolveCounterCostume(
  path: string,
  options: SpineFetchOptions = {},
): Promise<{ path: string; model: CsModel; urls: { json: string; atlas: string } }> {
  const target = counterTargetFromPath(path);
  if (!target) throw new Error(`Not a Counter:Side costume path: ${path}`);
  const catalog = await fetchCsManifest(options);
  const model = csModelFor(catalog, target.bundle, target.variant);
  if (!model) throw new Error(`Unknown Counter:Side model: ${target.bundle}/${target.variant}`);
  return { path: counterPath(model.bundle, model.variant), model, urls: counterUrls(model) };
}

/** The category buttons for a group, in display order, with the manifest's counts. */
export function csCategories(
  catalog: CsManifest,
  group: CsGroupId,
): { id: string; label: string; count: number }[] {
  const counts = new Map(catalog.categories.map((entry) => [entry.id, entry.count]));
  return CS_GROUP_CATEGORIES[group].map((id) => ({
    id,
    label: csCategoryLabel(id),
    count: counts.get(id) ?? 0,
  }));
}

/** One searchable model, labelled for the picker. */
export interface CsItem {
  model: CsModel;
  label: string;
  hint: string;
}

/**
 * The models in one group/category matching `query`, sorted by display name
 * and capped at `limit` (the picker only renders the first few dozen).
 */
export function csItems(
  catalog: CsManifest,
  group: CsGroupId,
  category = "",
  query = "",
  limit = 50,
): CsItem[] {
  const allowed = new Set(CS_GROUP_CATEGORIES[group]);
  const wanted = query.trim().toLowerCase();
  const found: CsItem[] = [];
  for (const model of catalog.models) {
    if (!allowed.has(model.category)) continue;
    if (category && model.category !== category) continue;
    const label = model.displayName || model.name;
    if (
      wanted &&
      !label.toLowerCase().includes(wanted) &&
      !model.name.toLowerCase().includes(wanted) &&
      !model.bundle.toLowerCase().includes(wanted) &&
      !model.variant.toLowerCase().includes(wanted)
    ) {
      continue;
    }
    found.push({ model, label, hint: model.name });
  }
  found.sort((a, b) => a.label.localeCompare(b.label));
  return found.slice(0, limit);
}
