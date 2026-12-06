/**
 * Inline canvas styles that cancel the character slot's Position offset.
 *
 * `scene.ts` moves the whole `.client_char` slot with inline `left`/`top`
 * percentages (the webao Position pad: horizontal shift and vertical lift).
 * The spine canvas is 100% of that slot, so without this the canvas starts
 * partway down the window and its top edge slices the character once he is
 * big enough (zoom, or any Y offset, hits that line). Negating the same
 * percentages re-lays the 100%-sized canvas over the whole game window.
 */
export function canvasEscapeOffset(
  left: string | null | undefined,
  top: string | null | undefined,
): { left: string; top: string } {
  const negate = (value: string | null | undefined): string => {
    const trimmed = String(value ?? "").trim();
    if (!trimmed || trimmed === "0" || trimmed === "0%") return "0";
    return trimmed.startsWith("-") ? trimmed.slice(1) : `-${trimmed}`;
  };
  return { left: negate(left), top: negate(top) };
}
