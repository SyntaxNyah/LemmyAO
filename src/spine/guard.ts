/**
 * Crash fallback for Live2D rendering. A failed GPU/WebGL session must not cost
 * the player their connection: rendering is turned off for this browser and
 * stays off (persisted) until the player re-enables it in the Live2D tab.
 *
 * Two failure modes are covered:
 *
 *  - a lost or refused WebGL context is caught live (the page survives; the
 *    courtroom canvases leave the stage and sprites take over);
 *  - a hard crash (renderer killed, tab gone) cannot run code, so a marker is
 *    armed while Live2D is on and cleared on normal page hide. Finding it at
 *    boot means the last session died, and the boot path starts with Live2D
 *    off instead of crashing again.
 */

import { effect } from "@vue/reactivity";
import { setSetting, settings } from "../core/settings";
import { logNotice } from "../core/log";

/** Written while Live2D is enabled; survives a crash, cleared on clean exit. */
const GUARD_KEY = "live2dGuard";

function readMarker(): boolean {
  try {
    return localStorage.getItem(GUARD_KEY) !== null;
  } catch {
    return false;
  }
}

function writeMarker(): void {
  try {
    localStorage.setItem(GUARD_KEY, "1");
  } catch {
    // Private mode: the live context-loss fallback still works.
  }
}

function clearMarker(): void {
  try {
    localStorage.removeItem(GUARD_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** True when the last session ended while Live2D was still rendering. */
export function live2dCrashMarkerSet(): boolean {
  return readMarker();
}

/** Arms the crash marker (Live2D rendering is on). */
export function armLive2dGuard(): void {
  writeMarker();
}

/** Clears the crash marker (rendering off, or the page closed normally). */
export function disarmLive2dGuard(): void {
  clearMarker();
}

/**
 * Turns Live2D off after a failure without touching the connection: the
 * current canvases are told to stand down and later messages use sprites.
 */
export function disableLive2dAfterFailure(reason: string): void {
  // The fallback is applied right now; a boot-time repeat is unnecessary.
  disarmLive2dGuard();
  setSetting("live2d", false);
  logNotice(
    `Live2D was disabled (${reason}) — the client keeps running on sprites. ` +
      "Re-enable it in the Live2D tab when you want it back.",
  );
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("live2d:disabled", { detail: reason }));
  }
}

/**
 * Boot-time crash fallback: when the previous session died with Live2D on,
 * start with rendering off. Returns true when it turned Live2D off.
 */
export function applyLive2dCrashFallback(): boolean {
  if (!readMarker()) return false;
  clearMarker();
  if (!settings.live2d) return false;
  setSetting("live2d", false);
  logNotice(
    "Live2D was disabled because the previous session stopped while it was rendering. " +
      "Re-enable it in the Live2D tab when you want it back.",
  );
  return true;
}

let installed = false;

/**
 * Installs the marker lifecycle, the boot fallback, and the live WebGL failure
 * hooks. Call once at client startup, before the app renders.
 */
export function installLive2dGuard(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  applyLive2dCrashFallback();

  // Arm while rendering is on, disarm the moment it is turned off.
  effect(() => {
    if (settings.live2d) armLive2dGuard();
    else disarmLive2dGuard();
  });

  // Closing or navigating a page normally is not a crash.
  window.addEventListener("pagehide", disarmLive2dGuard);

  // Capture phase: webglcontextlost does not bubble, and every spine canvas
  // (courtroom slots, the Live2D preview) must count, not just a focused one.
  const onGlFailure = (event: Event) => {
    if (!settings.live2d) return;
    if (!(event.target instanceof HTMLCanvasElement)) return;
    disableLive2dAfterFailure(
      event.type === "webglcontextcreationerror"
        ? "this GPU can't create a WebGL context"
        : "the graphics context was lost",
    );
  };
  window.addEventListener("webglcontextlost", onGlFailure, true);
  window.addEventListener("webglcontextcreationerror", onGlFailure, true);
}
