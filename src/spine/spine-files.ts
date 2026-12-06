/** Which pixi-spine parser runtime parses a skeleton version string. */
export type SpineRuntimeVersion = "3.7" | "3.8" | "4.0" | "4.1";

/**
 * Maps a skeleton's `skeleton.spine` version (e.g. "3.6.53") to the parser
 * runtime that reads it. Mirrors pixi-spine's detectSpineVersion: 3.6 and
 * older 3.x skeletons parse with the 3.7 runtime, and 4.0/4.1 each get their
 * own parser because their binary layouts differ. Returns null for formats no
 * bundled runtime supports (e.g. 4.2+).
 */
export function spineRuntimeVersion(skeletonVersion: unknown): SpineRuntimeVersion | null {
  const version = String(skeletonVersion ?? "").trim();
  if (version.startsWith("3.7") || version.startsWith("3.6") || version.startsWith("3.5")) return "3.7";
  if (version.startsWith("3.8")) return "3.8";
  if (/^3\.\d/.test(version)) return "3.7";
  if (version.startsWith("4.0")) return "4.0";
  if (version.startsWith("4.1")) return "4.1";
  return null;
}

/**
 * Reads the version string out of a binary `.skel` header. Spine's binary
 * format starts with two 32-bit hashes, then the version as a length-prefixed
 * UTF-8 string (length is an unsigned LEB128 with 0 = null, 1 = empty).
 * Returns "" when the file doesn't look like a skeleton.
 */
export function spineVersionFromBinary(bytes: Uint8Array): string {
  let offset = 8; // lowHash + highHash
  let byteCount = 0;
  let shift = 0;
  while (offset < bytes.length) {
    const byte = bytes[offset++];
    byteCount |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
    if (shift > 28) return "";
  }
  if (byteCount <= 1) return "";
  const length = byteCount - 1;
  if (offset + length > bytes.length) return "";
  try {
    return new TextDecoder().decode(bytes.subarray(offset, offset + length)).trim();
  } catch {
    return "";
  }
}

