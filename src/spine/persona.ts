/**
 * A "Live2D persona": the ShinyColors costume a player picked in the Live2D
 * tab, plus her animation: one body animation and at most one overlay per
 * category (`face_`, `eye_`, `lip_`), which merge cleanly with the body.
 *
 * It rides in the MS emote field as `sc:<costume path>:<body>+<overlays>`, so
 * every supporting client resolves the exact costume folder (important:
 * `stand` and `stand_costume` share an enza ID) and streams it into the
 * viewport. Clients without support show the missing sprite.
 */

export const OVERLAY_CATEGORIES = ["face", "eye", "lip"] as const;

export type OverlayCategory = (typeof OVERLAY_CATEGORIES)[number];

/** Zoom percent bounds: how much a costume may be scaled inside a slot. */
export const ZOOM_MIN = 50;
export const ZOOM_MAX = 999;
export const ZOOM_DEFAULT = 100;

/** Rounds a zoom percent into range (100% when the value is unusable). */
export function clampZoom(value: unknown): number {
  const zoom = Math.round(Number(value));
  if (!Number.isFinite(zoom)) return ZOOM_DEFAULT;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

export interface SpinePersona {
  /**
   * Costume identity: the ShinyColors enza ID (`1040260010`), a Nikke skeleton
   * stem (`c010_00`), or a Trickcal folder/stem pair; derived from `path`.
   */
  enzaId: string;
  /**
   * The exact costume: a ShinyColors folder (`spine/idols/stand/1040260010/`),
   * a Nikke costume path (`nikke/c010/c010_00`), or a Trickcal path
   * (`trickcal/Vivi%20%28Divine%29/ViviDivine`).
   */
  path: string;
  /** The dress name, for the UI. */
  label: string;
  /** The single body animation (`wait` when the player hasn't picked one). */
  body: string;
  /** At most one `face_`/`eye_`/`lip_` overlay per category. */
  overlays: string[];
  /** Zoom percent (50-300, default 100): everyone sees the same zoom. */
  zoom?: number;
}

/** What the emote field carries on the wire. */
export interface WirePersona {
  enzaId: string;
  path: string;
  body: string;
  overlays: string[];
  zoom: number;
}

const WIRE_PREFIX = "sc:";
const STORAGE_KEY = "live2dPersonas";

/** Nikke costume paths (`nikke/<id>[/aim|cover]/<stem>`); the stem is the identity. */
const NIKKE_PATH = /^nikke\/[A-Za-z0-9_-]+\/(?:(?:aim|cover)\/)?[A-Za-z0-9_-]+$/;
/** Arknights model paths (`arknights/<folder>`); `~` stands in for `#` on the
 * wire (the MS packet's `#` field separator), the folder is the identity. */
const ARK_PATH = /^arknights\/[A-Za-z0-9_~.-]+$/;
/** Counter:Side paths (`counter/<bundle>/<variant>`); bundle/variant is the identity. */
const COUNTER_PATH = /^counter\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/;
/** Trickcal paths (`trickcal/<encoded folder>/<stem>`); the stem is the identity. */
const TRICKCAL_PATH = /^trickcal\/(?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})+\/[A-Za-z0-9_-]+$/;

/** Only characters the `:`/`+`/`*` wire separators can't split survive encoding. */
const cleanAnimation = (name: string) => String(name ?? "").replace(/[+:#*\s]/g, "");

/** The category an overlay belongs to, or null for body animations. */
export function overlayCategory(name: string): OverlayCategory | null {
  const match = /^(face|eye|lip)_/i.exec(String(name ?? ""));
  return match ? (match[1].toLowerCase() as OverlayCategory) : null;
}

/** Keeps at most one overlay per category (the first seen wins). */
export function onePerCategory(names: readonly string[]): string[] {
  const seen = new Set<OverlayCategory>();
  const out: string[] = [];
  for (const name of names) {
    const category = overlayCategory(name);
    if (!category || seen.has(category)) continue;
    seen.add(category);
    out.push(name);
  }
  return out;
}

/**
 * Encodes a persona into the MS emote field. A non-default zoom rides as a
 * trailing `*<percent>` on the animation list (`…:talk+lip_wait*150`); old
 * Live2D clients read it as part of the animation name, find no match and
 * fall back to `wait`, so nothing breaks.
 */
export function encodePersona(
  persona: Pick<SpinePersona, "path" | "body" | "overlays"> & { zoom?: number },
): string {
  const path = String(persona.path ?? "").replace(/^\/+/, "");
  const body = cleanAnimation(persona.body) || "wait";
  const overlays = onePerCategory(persona.overlays.map(cleanAnimation).filter(Boolean));
  const zoom = clampZoom(persona.zoom ?? ZOOM_DEFAULT);
  const zoomSuffix = zoom === ZOOM_DEFAULT ? "" : `*${zoom}`;
  return `${WIRE_PREFIX}${path}:${[body, ...overlays].join("+")}${zoomSuffix}`;
}

/** Decodes a persona from an emote field, or null when it isn't one. */
export function decodePersona(emote: string | null | undefined): WirePersona | null {
  const value = String(emote ?? "").trim();
  if (!value.toLowerCase().startsWith(WIRE_PREFIX)) return null;
  const rest = value.slice(WIRE_PREFIX.length);
  const colon = rest.lastIndexOf(":");
  if (colon <= 0) return null;
  const path = rest.slice(0, colon).replace(/^\/+/, "");
  // `#` is not used on the wire (Arknights skin folders encode it as `~`), but
  // `~` and a stray `#` are safe to accept when decoding.
  if (!path || path.includes("..") || !/^[\w.#~/%/-]+$/.test(path)) return null;
  // Nikke and Arknights paths carry their skeleton identity; ShinyColors
  // paths are identified by the numeric enza ID in the last segment.
  const enzaId = path.startsWith("nikke/")
    ? (NIKKE_PATH.test(path) ? path.split("/").filter(Boolean).pop() ?? "" : "")
    : path.startsWith("arknights/")
      ? (ARK_PATH.test(path) ? path.slice("arknights/".length).replace(/~/g, "#") : "")
      : path.startsWith("counter/")
        ? (COUNTER_PATH.test(path) ? path.slice("counter/".length) : "")
        : path.startsWith("trickcal/")
          ? (TRICKCAL_PATH.test(path) ? path.slice("trickcal/".length) : "")
          : enzaIdFromPath(path);
  if (!enzaId) return null;
  const rawParts = rest.slice(colon + 1).split("+");
  // A trailing `*<percent>` is the zoom, not part of the last animation name.
  // Three digits cover the whole 50-999% range.
  let zoom = ZOOM_DEFAULT;
  const last = rawParts[rawParts.length - 1] ?? "";
  const zoomMatch = /\*(\d{1,3})$/.exec(last);
  if (zoomMatch) {
    zoom = clampZoom(zoomMatch[1]);
    rawParts[rawParts.length - 1] = last.slice(0, zoomMatch.index);
  }
  const parts = rawParts.map(cleanAnimation).filter(Boolean);
  const body = parts.shift() || "wait";
  const overlays = onePerCategory(parts.filter((name) => overlayCategory(name)));
  return { enzaId, path, body, overlays, zoom };
}

/** The costume ID a folder path ends with (its last segment), or null. */
export function enzaIdFromPath(path: string): string | null {
  const last = String(path ?? "").split("/").filter(Boolean).pop() ?? "";
  return /^\d{6,}$/.test(last) ? last : null;
}

// --- per-character storage (localStorage) ---------------------------------

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readAll(storage: StorageLike | null): Record<string, SpinePersona> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const out: Record<string, SpinePersona> = {};
    for (const [key, value] of Object.entries(parsed ?? {})) {
      const persona = value as Partial<SpinePersona> | null;
      if (!persona || typeof persona.enzaId !== "string" || typeof persona.path !== "string") continue;
      out[key] = {
        enzaId: persona.enzaId,
        path: persona.path,
        label: String(persona.label ?? ""),
        body: String(persona.body ?? "wait") || "wait",
        overlays: Array.isArray(persona.overlays)
          ? onePerCategory(persona.overlays.map(String).filter(Boolean))
          : [],
        // Zoom is only persisted when it differs from the default.
        ...(persona.zoom !== undefined && clampZoom(persona.zoom) !== ZOOM_DEFAULT
          ? { zoom: clampZoom(persona.zoom) }
          : {}),
      };
    }
    return out;
  } catch {
    return {};
  }
}

/** The persona saved for a character folder name, or null. */
export function loadPersona(
  charName: string,
  storage: StorageLike | null = defaultStorage(),
): SpinePersona | null {
  return readAll(storage)[String(charName ?? "").toLowerCase()] ?? null;
}

/** Saves (or clears, with null) a character's persona. */
export function savePersona(
  charName: string,
  persona: SpinePersona | null,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  const all = readAll(storage);
  const key = String(charName ?? "").toLowerCase();
  if (persona) all[key] = persona;
  else delete all[key];
  try {
    if (Object.keys(all).length) storage.setItem(STORAGE_KEY, JSON.stringify(all));
    else storage.removeItem(STORAGE_KEY);
  } catch {
    // Private-mode quota; the choice just won't persist.
  }
}


