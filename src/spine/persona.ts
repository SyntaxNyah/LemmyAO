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

export interface SpinePersona {
  enzaId: string;
  /** The exact costume folder, e.g. `spine/idols/stand_costume/1040260010/`. */
  path: string;
  /** The dress name, for the UI. */
  label: string;
  /** The single body animation (`wait` when the player hasn't picked one). */
  body: string;
  /** At most one `face_`/`eye_`/`lip_` overlay per category. */
  overlays: string[];
}

/** What the emote field carries on the wire. */
export interface WirePersona {
  enzaId: string;
  path: string;
  body: string;
  overlays: string[];
}

const WIRE_PREFIX = "sc:";
const STORAGE_KEY = "live2dPersonas";

/** Only characters the `:`/`+` wire separators can't split survive encoding. */
const cleanAnimation = (name: string) => String(name ?? "").replace(/[+:#\s]/g, "");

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

/** Encodes a persona into the MS emote field. */
export function encodePersona(
  persona: Pick<SpinePersona, "path" | "body" | "overlays">,
): string {
  const path = String(persona.path ?? "").replace(/^\/+/, "");
  const body = cleanAnimation(persona.body) || "wait";
  const overlays = onePerCategory(persona.overlays.map(cleanAnimation).filter(Boolean));
  return `${WIRE_PREFIX}${path}:${[body, ...overlays].join("+")}`;
}

/** Decodes a persona from an emote field, or null when it isn't one. */
export function decodePersona(emote: string | null | undefined): WirePersona | null {
  const value = String(emote ?? "").trim();
  if (!value.toLowerCase().startsWith(WIRE_PREFIX)) return null;
  const rest = value.slice(WIRE_PREFIX.length);
  const colon = rest.lastIndexOf(":");
  if (colon <= 0) return null;
  const path = rest.slice(0, colon).replace(/^\/+/, "");
  if (!path || path.includes("..") || !/^[\w./-]+$/.test(path)) return null;
  const enzaId = enzaIdFromPath(path);
  if (!enzaId) return null;
  const parts = rest
    .slice(colon + 1)
    .split("+")
    .map(cleanAnimation)
    .filter(Boolean);
  const body = parts.shift() || "wait";
  const overlays = onePerCategory(parts.filter((name) => overlayCategory(name)));
  return { enzaId, path, body, overlays };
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


