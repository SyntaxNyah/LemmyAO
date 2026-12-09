/** Server-safe IC message splitting: one part per send, never past the limit. */

export const MESSAGE_SPLIT_MIN = 50;
export const MESSAGE_SPLIT_MAX = 250;

const clampLimit = (limit: number) =>
  Number.isFinite(limit) ? Math.min(MESSAGE_SPLIT_MAX, Math.max(1, Math.floor(limit))) : MESSAGE_SPLIT_MAX;

/**
 * Moves a cut before an inline AO command so `\p500`, `\s` and `\f` are never
 * split between messages. The caller may still cut a tag or markdown token;
 * this keeps the playback commands intact.
 */
function safeCut(chars: readonly string[], start: number, end: number): number {
  if (end <= start || end >= chars.length) return end;
  // A cut directly after the backslash would leave the command head behind.
  if (chars[end - 1] === "\\") return end - 1;
  for (let slash = end - 1; slash >= Math.max(start, end - 7); slash--) {
    if (chars[slash] !== "\\") continue;
    const command = chars[slash + 1];
    if (command === "p") {
      const tail = chars.slice(slash + 2, end);
      if (tail.every((char) => /^\d$/.test(char))) return slash;
    }
    if ((command === "s" || command === "f") && end === slash + 1) return slash;
    break;
  }
  return end;
}

/**
 * Splits an IC message into parts no longer than `limit` code points. Cuts
 * prefer whitespace in the last part of the slice, then fall back to the hard
 * limit; surrogate pairs are never cut. Joining the parts gives the original
 * message back.
 */
export function splitICMessage(message: string, limit = MESSAGE_SPLIT_MAX): string[] {
  const size = clampLimit(limit);
  const chars = Array.from(message);
  if (chars.length <= size) return [message];

  const parts: string[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = Math.min(start + size, chars.length);
    if (end < chars.length) {
      end = safeCut(chars, start, end);
      // Prefer a word boundary, but don't make a part shorter than ~55% of the
      // requested size just because an early space happens to be nearby.
      const floor = start + Math.max(1, Math.floor(size * 0.55));
      for (let i = end; i > floor; i--) {
        if (/\s/.test(chars[i - 1])) {
          end = i;
          break;
        }
      }
      if (end <= start) end = Math.min(start + size, chars.length);
    }
    const part = chars.slice(start, end).join("");
    if (part) parts.push(part);
    start = end;
  }
  return parts.length ? parts : [message];
}
