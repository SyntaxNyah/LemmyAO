/**
 * A "Live2D persona": the ShinyColors costume a player picked in the Live2D
 * tab, plus her animation: one body animation and any `face_`/`lip_`/`eye_`
 * overlays (those merge cleanly; two body animations don't).
 *
 * It rides in the MS emote field as `sc:<enzaId>:<body>+<overlay>+…`, so every
 * supporting client resolves the same costume from the ShinyColors API and
 * streams it into the viewport. Clients without support look for that sprite
 * name and show the missing sprite (accepted trade-off).
 */

import { isOverlayAnimation } from "./animations";

export interface SpinePersona {
  enzaId: string;
  /** Costume folder, e.g. `spine/idols/stand/1040260010/`. */
  path: string;
  /** The dress name, for the UI. */
  label: string;
  /** The single body animation (`wait` when the player hasn't picked one). */
  body: string;
  /** `face_`/`lip_`/`eye_` overlay animations layered over the body. */
  overlays: string[];
}

/** What the emote field carries on the wire. */
export interface WirePersona {
  enzaId: string;
  body: string;
  overlays: string[];
}

const WIRE_PREFIX = "sc:";
const STORAGE_KEY = "live2dPersonas";
/** A persona past this many overlays is certainly junk. */
const MAX_OVERLAYS = 6;

/** Only characters the `+`/`:` wire separators can't split survive encoding. */
const cleanAnimation = (name: string) => String(name ?? "").replace(/[+:#\s]/g, "");

/** Encodes a persona into the MS emote field. */
export function encodePersona(persona: Pick<SpinePersona, "enzaId" | "body" | "overlays">): string {
  const body = cleanAnimation(persona.body) || "wait";
  const overlays = persona.overlays
    .map(cleanAnimation)
    .filter((name) => name && isOverlayAnimation(name))
    .slice(0, MAX_OVERLAYS);
  return `${WIRE_PREFIX}${persona.enzaId}:${[body, ...overlays].join("+")}`;
}

/** Decodes a persona from an emote field, or null when it isn't one. */
export function decodePersona(emote: string | null | undefined): WirePersona | null {
  const value = String(emote ?? "").trim();
  if (!value.toLowerCase().startsWith(WIRE_PREFIX)) return null;
  const rest = value.slice(WIRE_PREFIX.length);
  const colon = rest.indexOf(":");
  if (colon <= 0) return null;
  const enzaId = rest.slice(0, colon);
  if (!/^\d{6,}$/.test(enzaId)) return null;
  const parts = rest
    .slice(colon + 1)
    .split("+")
    .map(cleanAnimation)
    .filter(Boolean);
  const body = parts.shift() || "wait";
  // Anything but an overlay after the body came from junk; drop it.
  const overlays = parts.filter((name) => isOverlayAnimation(name)).slice(0, MAX_OVERLAYS);
  return { enzaId, body, overlays };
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
          ? persona.overlays.map(String).filter((name) => !!name && isOverlayAnimation(name))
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


