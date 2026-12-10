/** Which pixi-spine parser runtime parses a skeleton version string. */
export type SpineRuntimeVersion = "3.7" | "3.8" | "4.0" | "4.1";

/**
 * The skeleton's setup skin. Every source prefers `Normal` first; the
 * `non-default` mode (used by Trickcal, whose exports can carry a placeholder
 * `default` skin ahead of the real one) then skips `default` before falling
 * back to it.
 */
export type DefaultSkinMode = "normal" | "non-default";

/** Picks the setup skin name for a skeleton's internal skins. */
export function defaultSkinName(
  names: readonly unknown[],
  mode: DefaultSkinMode = "normal",
): string | null {
  const list = names.map((name) => String(name ?? "").trim()).filter(Boolean);
  const normal = list.find((name) => name.toLowerCase() === "normal");
  if (normal) return normal;
  if (mode === "non-default") {
    const other = list.find((name) => name.toLowerCase() !== "default");
    if (other) return other;
  }
  return list.find((name) => name.toLowerCase() === "default") ?? list[0] ?? null;
}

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

/** One length-prefixed string from a spine binary (0 = null, 1 = empty). */
function readSpineString(bytes: Uint8Array, start: number): { text: string; end: number } | null {
  let offset = start;
  let byteCount = 0;
  let shift = 0;
  while (offset < bytes.length) {
    const byte = bytes[offset++];
    byteCount |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
    if (shift > 28) return null;
  }
  if (offset > bytes.length) return null;
  // 0 is a null string and 1 an empty one; both carry no bytes.
  if (byteCount <= 1) return { text: "", end: offset };
  const length = byteCount - 1;
  if (offset + length > bytes.length) return null;
  try {
    return {
      text: new TextDecoder().decode(bytes.subarray(offset, offset + length)).trim(),
      end: offset + length,
    };
  } catch {
    return null;
  }
}

/** A version-shaped spine string, e.g. "4.1.20" or "3.8.99". */
const SPINE_VERSION = /^\d+\.\d+/;

/**
 * Resolves an atlas page name against the atlas URL. Page names are file
 * names, so every `#` (Arknights skins/illustrations use it, e.g.
 * `dyn_illust_char_003_kalts_boc#6.png`) must be percent-encoded before URL
 * parsing or it would be read as a fragment and the texture 404.
 */
export function spinePageUrl(pageName: string, atlasUrl: string, base?: string): string {
  const encoded = String(pageName)
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  try {
    const root = base ?? (typeof document !== "undefined" ? document.baseURI : "http://localhost/");
    return new URL(encoded, new URL(atlasUrl, root)).href;
  } catch {
    return encoded;
  }
}

/**
 * Some exports omit `time` on a zero-time frame (draw order / events). The 3.7
 * runtime reads that as NaN and rejects the whole skeleton; default it to 0.
 * Mutates and returns the same JSON (callers don't reuse the raw frame times).
 */
export function sanitizeSpineJson(json: unknown): unknown {
  const root = json as { animations?: Record<string, unknown> } | null;
  if (!root || typeof root !== "object" || !root.animations) return json;
  for (const animation of Object.values(root.animations)) {
    if (!animation || typeof animation !== "object") continue;
    for (const key of ["drawOrder", "events"] as const) {
      const frames = (animation as Record<string, unknown>)[key];
      if (!Array.isArray(frames)) continue;
      for (const frame of frames) {
        if (frame && typeof frame === "object" && typeof (frame as { time?: unknown }).time !== "number") {
          (frame as { time?: number }).time = 0;
        }
      }
    }
  }
  return json;
}

/** Copies the skeleton header with the version a parser runtime expects. */
export function retagSpineJson(json: unknown, runtime: SpineRuntimeVersion): unknown {
  const record = json as { skeleton?: Record<string, unknown> } | null;
  if (!record || typeof record !== "object" || !record.skeleton) return json;
  const spine =
    runtime === "3.7" ? "3.7.93" : runtime === "3.8" ? "3.8.99" : runtime === "4.0" ? "4.0.47" : "4.1.20";
  return { ...record, skeleton: { ...record.skeleton, spine } };
}

/**
 * Reads the version string out of a binary `.skel` header. Spine 3.8 (and
 * older) binaries lead with the skeleton hash *string*, then the version
 * ("3.8.99"); 4.x lead with two int32 hashes, so the version is the first
 * string after 8 bytes. The first version-shaped string from either layout
 * wins. Returns "" when the file does not look like a skeleton.
 */
export function spineVersionFromBinary(bytes: Uint8Array): string {
  const first = readSpineString(bytes, 0);
  if (first) {
    if (SPINE_VERSION.test(first.text)) return first.text;
    const second = readSpineString(bytes, first.end);
    if (second && SPINE_VERSION.test(second.text)) return second.text;
  }
  const afterHashes = readSpineString(bytes, 8); // lowHash + highHash
  return afterHashes && SPINE_VERSION.test(afterHashes.text) ? afterHashes.text : "";
}