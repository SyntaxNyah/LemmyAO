import type { SpineController } from "./spineController";

export type { SpineInfo, SpineState } from "./types";

let controllerPromise: Promise<SpineController | null> | null = null;
let resolved: SpineController | null = null;

/**
 * Lazily constructs the single spine controller, dynamically importing PIXI
 * only the first time a spine character is seen so ordinary sessions never
 * pay for the runtime. Returns null if the runtime fails to load.
 */
export function getSpineController(): Promise<SpineController | null> {
  if (!controllerPromise) {
    controllerPromise = import("./spineController")
      .then(({ SpineController }): SpineController => {
        resolved = new SpineController();
        return resolved;
      })
      .catch((error): SpineController | null => {
        console.warn("Failed to initialize the spine character runtime:", error);
        return null;
      });
  }
  return controllerPromise;
}

/**
 * Returns the controller only if it has already been created. Used by the
 * teardown path so a plain 2D message never triggers the PIXI import.
 */
export function existingSpineController(): SpineController | null {
  return resolved;
}
