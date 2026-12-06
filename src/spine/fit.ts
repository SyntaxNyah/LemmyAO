/**
 * Framing math for spine characters, kept PIXI-free so it can be unit-tested
 * directly (the runtime module pulls in the whole renderer).
 */

/** How a skeleton is framed inside a viewport. */
export type SpineFitMode = "contain" | "height";

/** A skeleton's pose bounds, in the skeleton's local space. */
export interface SpineFitBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Resulting scale + position for the spine container. */
export interface SpineFit {
  scale: number;
  x: number;
  y: number;
}

/**
 * Computes the scale and position that place `bounds` inside a viewport.
 *
 * `contain` fits the whole pose bounding box inside the viewport (the
 * Settings viewer). `height` fills the viewport height and sits the feet on
 * the bottom edge, letting a wide pose crop horizontally: courtroom slots
 * already frame a character the way 2D sprites are framed, so a rig whose
 * pose bounds are wide or tall beyond the visible body should still fill the
 * slot instead of shrinking to fit its box.
 *
 * Returns null when the result would be degenerate (a skeleton without a
 * usable size).
 */
export function computeSpineFit(
  bounds: SpineFitBounds,
  width: number,
  height: number,
  margin = 0.92,
  mode: SpineFitMode = "contain",
): SpineFit | null {
  const w = bounds.width > 0 ? bounds.width : 1;
  const h = bounds.height > 0 ? bounds.height : 1;
  const scale = mode === "height" ? (height / h) * margin : Math.min(width / w, height / h) * margin;
  if (!Number.isFinite(scale) || scale <= 0) return null;
  return {
    scale,
    x: (width - w * scale) / 2 - bounds.x * scale,
    y:
      mode === "height"
        ? height - (bounds.y + h) * scale // feet on the viewport's bottom edge
        : (height - h * scale) / 2 - bounds.y * scale,
  };
}
