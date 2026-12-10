/**
 * What the offset preview should show for a character: the exact costume the
 * next message will stream (a Live2D persona, or the char.ini spine model),
 * so dragging the Position pad previews the rig itself instead of a 2D sprite
 * that the viewport won't render.
 */

import { modelFormat } from "../core/character";
import {
  clampZoom,
  loadPersona,
  onePerCategory,
  ZOOM_DEFAULT,
  type SpinePersona,
} from "./persona";
import { nikkeUrls } from "./nikke";
import { resolveArkCostume } from "./arknights";
import { resolveCounterCostume } from "./counterside";
import { resolveShinyCostume, spineDataUrls } from "./shinycolors";
import { resolveTrickcalCostume } from "./trickcal";

/** The costume to ghost-render, in the shape `SpinePreview.show` accepts. */
export interface GhostCostume {
  urls: { json?: string; skel?: string; atlas: string; pma?: boolean };
  /** The persona's body clip; null plays the skeleton's own idle. */
  body: string | null;
  /** The persona's face_/eye_/lip_ overlays (one per category). */
  overlays: string[];
  /** Zoom percent, so the ghost matches what the message renders. */
  zoom: number;
}

/** Test seams: a storage and costume resolvers instead of the live ones. */
export interface GhostDeps {
  storage?: Parameters<typeof loadPersona>[1];
  shinyCostume?: (spec: string) => Promise<{ urls: { json: string; atlas: string } }>;
  arkCostume?: (path: string) => Promise<{ urls: { skel: string; atlas: string } }>;
  counterCostume?: (path: string) => Promise<{ urls: { json: string; atlas: string } }>;
  trickcalCostume?: (path: string) => Promise<{
    urls: { skel: string; atlas: string; pma?: boolean };
  }>;
}

type GhostCharacter = { name: string; model?: string } | null | undefined;

async function personaCostume(persona: SpinePersona, deps: GhostDeps): Promise<GhostCostume> {
  const body = persona.body || null;
  const overlays = onePerCategory(persona.overlays);
  const zoom = clampZoom(persona.zoom ?? ZOOM_DEFAULT);
  // Arknights models live on the Ark-Models database; their pages are PMA.
  if (persona.path.toLowerCase().startsWith("arknights/")) {
    const costume = await (deps.arkCostume ?? resolveArkCostume)(persona.path);
    return { urls: { skel: costume.urls.skel, atlas: costume.urls.atlas, pma: true }, body, overlays, zoom };
  }
  // Counter:Side models are Spine 3.7 JSON files on the Asset_spine archive.
  if (persona.path.toLowerCase().startsWith("counter/")) {
    const costume = await (deps.counterCostume ?? resolveCounterCostume)(persona.path);
    return { urls: { json: costume.urls.json, atlas: costume.urls.atlas }, body, overlays, zoom };
  }
  // Trickcal models are Spine 4.1 binaries with premultiplied pages.
  if (persona.path.toLowerCase().startsWith("trickcal/")) {
    const costume = await (deps.trickcalCostume ?? resolveTrickcalCostume)(persona.path);
    return { urls: costume.urls, body, overlays, zoom };
  }
  // The path names its source: Nikke costumes stream from their own host,
  // ShinyColors folders through the /shinycolors/ proxy.
  const urls = persona.path.toLowerCase().startsWith("nikke/")
    ? nikkeUrls(persona.path)
    : spineDataUrls(persona.path);
  return {
    urls: "skel" in urls ? { skel: urls.skel, atlas: urls.atlas } : { json: urls.json, atlas: urls.atlas },
    body,
    overlays,
    zoom,
  };
}

/**
 * Resolves the spine costume `character` will render, or null when it is an
 * ordinary 2D sprite character. A saved persona always wins (it overrides the
 * char.ini model on the wire); otherwise a `model = *.json` spine character or
 * a `shinycolors:` (spine-api) character resolves to its default costume.
 */
export async function resolveGhostCostume(
  character: GhostCharacter,
  assetHost: string,
  deps: GhostDeps = {},
): Promise<GhostCostume | null> {
  const name = String(character?.name ?? "");
  if (!name) return null;

  const persona = loadPersona(name, deps.storage);
  if (persona) return personaCostume(persona, deps);

  const model = String(character?.model ?? "");
  const format = modelFormat(model);
  if (format === "spine") {
    // Same URLs the courtroom builds for a local char.ini spine model.
    const folder = `${assetHost}characters/${encodeURI(name.toLowerCase())}/`;
    const json = `${folder}${encodeURI(model)}`;
    return { urls: { json, atlas: json.replace(/\.json$/i, ".atlas") }, body: null, overlays: [], zoom: ZOOM_DEFAULT };
  }
  if (format === "spine-api") {
    try {
      const costume = await (deps.shinyCostume ?? resolveShinyCostume)(model);
      return {
        urls: { json: costume.urls.json, atlas: costume.urls.atlas },
        body: null,
        overlays: [],
        zoom: ZOOM_DEFAULT,
      };
    } catch {
      return null;
    }
  }
  return null;
}
