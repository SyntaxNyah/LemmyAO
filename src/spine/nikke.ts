/**
 * Nikke Live2D costumes, streamed from the nikke-db-legacy asset host.
 *
 * Skeletons are binary `.skel` files (Spine 4.0.x / 4.1.x) and the host sends
 * `Access-Control-Allow-Origin: *`, so they stream directly through the same
 * cache-first fetcher as AO assets (no same-origin proxy needed). The manifest
 * lists every costume's display name and folder id.
 */

import { cachedFetch, type SpineFetchOptions } from "./caching";

export const NIKKE_DB = "https://nikke-db-legacy.pages.dev/";
export const NIKKE_L2D = `${NIKKE_DB}l2d/`;
export const NIKKE_MANIFEST = `${NIKKE_DB}js/json/l2d.json`;

/** The three skeletons a costume folder can hold. */
export type NikkePose = "full" | "aim" | "cover";

export const NIKKE_POSES: readonly { pose: NikkePose; label: string }[] = [
  { pose: "full", label: "Full body" },
  { pose: "aim", label: "Aim" },
  { pose: "cover", label: "Cover" },
];

/** One costume from the host's l2d.json. */
export interface NikkeCostume {
  name: string;
  /** Folder id, e.g. `c010` or a skin's `c010_02`. */
  id: string;
  /** The manifest's spine hint (`"4.1"` for newer files, `"4.0"` otherwise). */
  version: string;
}

const ID = /^[A-Za-z0-9_-]+$/;
const MODEL_PREFIX = "nikke:";

/** Flattens and validates the host's l2d.json, sorted by display name. */
export function parseNikkeManifest(value: unknown): NikkeCostume[] {
  const list = Array.isArray(value) ? value : [];
  const found = new Map<string, NikkeCostume>();
  for (const entry of list) {
    const record = entry as { name?: unknown; id?: unknown; version?: unknown } | null;
    const id = String(record?.id ?? "").trim();
    if (!ID.test(id) || found.has(id.toLowerCase())) continue;
    const name = String(record?.name ?? id).trim() || id;
    found.set(id.toLowerCase(), { name, id, version: String(record?.version ?? "4.0") });
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

let manifest: Promise<NikkeCostume[]> | null = null;

/** The (cache-first) costume list; one request per session, retried on failure. */
export function fetchNikkeManifest(options: SpineFetchOptions = {}): Promise<NikkeCostume[]> {
  if (!manifest) {
    manifest = (async () => {
      const response = await cachedFetch(NIKKE_MANIFEST, { cacheStorage: options.cacheStorage });
      if (!response.ok) throw new Error(`Could not load ${NIKKE_MANIFEST} (HTTP ${response.status}).`);
      return parseNikkeManifest(JSON.parse(await response.text()) as unknown);
    })();
    manifest.catch(() => {
      manifest = null;
    });
  }
  return manifest;
}

/** A parsed costume path: `nikke/<id>/<stem>` or `nikke/<id>/<pose>/<stem>`. */
export interface NikkePath {
  id: string;
  pose: NikkePose;
  /** The skeleton file stem, e.g. `c010_00` or `c010_aim_00`. */
  stem: string;
}

/** Parses a costume's persona path, or null when it isn't one. */
export function parseNikkePath(path: string): NikkePath | null {
  const parts = String(path ?? "")
    .trim()
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean);
  if (parts[0]?.toLowerCase() !== "nikke") return null;
  if (parts.length === 3) {
    const [, id, stem] = parts;
    if (!ID.test(id) || !ID.test(stem)) return null;
    return { id, pose: "full", stem };
  }
  if (parts.length === 4) {
    const [, id, folder, stem] = parts;
    const pose = folder.toLowerCase();
    if (pose !== "aim" && pose !== "cover") return null;
    if (!ID.test(id) || !ID.test(stem)) return null;
    return { id, pose, stem };
  }
  return null;
}

/** The costume's skeleton and atlas URLs on the Nikke host. */
export function nikkeUrls(path: string): { skel: string; atlas: string } {
  const parsed = parseNikkePath(path);
  if (!parsed) throw new Error(`Not a Nikke costume path: ${path}`);
  const folder = parsed.pose === "full" ? "" : `${parsed.pose}/`;
  const base = `${NIKKE_L2D}${parsed.id}/${folder}${parsed.stem}`;
  return { skel: `${base}.skel`, atlas: `${base}.atlas` };
}

/** The persona path for a costume id in a pose (full body by default). */
export function nikkeCostumePath(id: string, pose: NikkePose = "full"): string {
  if (!ID.test(id)) throw new Error(`Bad Nikke costume id: ${id}`);
  if (pose === "full") return `nikke/${id}/${id}_00`;
  return `nikke/${id}/${pose}/${id}_${pose}_00`;
}

/** Parses a char.ini `model = nikke:<id>[/<pose>]` spec. */
export function parseNikkeModel(model: string): { id: string; pose: NikkePose } | null {
  const value = String(model ?? "").trim();
  if (!value.toLowerCase().startsWith(MODEL_PREFIX)) return null;
  const rest = value.slice(MODEL_PREFIX.length).replace(/^\/+/, "");
  const [id, pose = "full"] = rest.split("/");
  if (!ID.test(id)) return null;
  const wanted = pose.toLowerCase();
  if (wanted !== "full" && wanted !== "aim" && wanted !== "cover") return null;
  return { id, pose: wanted };
}

/**
 * Resolves a Nikke model to the costume path and its data URLs. Accepts both
 * a char.ini spec (`nikke:c010`, `nikke:c010/aim`) and an exact costume path
 * (`nikke/c010/c010_00`) as carried by personas.
 */
export function resolveNikkeCostume(model: string): { path: string; pose: NikkePose; urls: { skel: string; atlas: string } } {
  const value = String(model ?? "").trim();
  const parsed = value.toLowerCase().startsWith("nikke/")
    ? parseNikkePath(value)
    : (() => {
      const spec = parseNikkeModel(value);
      return spec ? parseNikkePath(nikkeCostumePath(spec.id, spec.pose)) : null;
    })();
  if (!parsed) throw new Error(`Not a Nikke model: ${model}`);
  const path = nikkeCostumePath(parsed.id, parsed.pose);
  return { path, pose: parsed.pose, urls: nikkeUrls(path) };
}
