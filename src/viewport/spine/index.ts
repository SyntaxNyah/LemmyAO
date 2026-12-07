import type { SpineController } from "./spineController";

export type { SpineInfo, SpineState } from "./types";

/** Which viewport slot a controller drives (speaker or pair character). */
export type SpineSlot = "char" | "pair";

const controllerPromises: Partial<Record<SpineSlot, Promise<SpineController | null>>> = {};
const resolved: Partial<Record<SpineSlot, SpineController | null>> = {};

/**
 * Lazily constructs one spine controller per slot, dynamically importing PIXI
 * only the first time a spine character is seen in that slot so ordinary
 * sessions never pay for the runtime. Returns null if it fails to load.
 *
 * Each slot owns its own canvas + PIXI app, which is what makes a Live2D
 * speaker and a Live2D pair able to coexist.
 */
export function getSpineController(slot: SpineSlot = "char"): Promise<SpineController | null> {
  let promise = controllerPromises[slot];
  if (!promise) {
    promise = import("./spineController")
      .then(({ SpineController }): SpineController => {
        const controller = new SpineController();
        resolved[slot] = controller;
        return controller;
      })
      .catch((error): SpineController | null => {
        console.warn(`Failed to initialize the spine runtime for the ${slot}:`, error);
        return null;
      });
    controllerPromises[slot] = promise;
  }
  return promise;
}

/**
 * Returns a slot's controller only if it already exists. Used by teardown
 * paths so a plain 2D message never triggers the PIXI import.
 */
export function existingSpineController(slot: SpineSlot = "char"): SpineController | null {
  return resolved[slot] ?? null;
}

// Live2D was switched off (the Live2D tab, or the crash fallback in
// src/spine/guard.ts): existing courtroom canvases leave the stage so the
// client keeps running on sprites instead of rendering a dead rig.
if (typeof window !== "undefined") {
  window.addEventListener("live2d:disabled", () => {
    for (const slot of ["char", "pair"] as const) resolved[slot]?.hide();
  });
}
