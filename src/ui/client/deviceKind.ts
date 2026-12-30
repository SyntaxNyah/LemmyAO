import type { DeviceKind } from "./panelLayout";

/**
 * Which default arrangement this browser starts with. A desktop browser has a
 * mouse or trackpad, which reports a fine pointer; phones and tablets report a
 * coarse one. Anything else keeps the compact layout, which fits in less space.
 */
export function deviceKind(): DeviceKind {
  return matchMedia("(pointer: fine)").matches ? "desktop" : "touch";
}