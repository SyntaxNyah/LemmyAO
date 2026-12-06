/**
 * Zoom math for spine characters, kept PIXI-free so it can be unit-tested
 * directly (the runtime module pulls in the whole renderer).
 */

/** A skeleton's pose bounds, in the skeleton's local space. */
export interface SpineZoomBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A placed spine container: scale plus its position. */
export interface SpineTransform {
  scale: number;
  x: number;
  y: number;
}

/**
 * Applies a zoom factor to a fitted transform, keeping the pose's horizontal
 * center and its feet line fixed: zooming in grows the rig upward (hair and
 * ears may crop at the top of the slot) and never lifts it off the floor or
 * shifts it sideways. `zoom = 1` returns the transform untouched.
 */
export function zoomSpineTransform(
  fit: SpineTransform,
  bounds: SpineZoomBounds,
  zoom: number,
): SpineTransform {
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom === 1) return fit;
  const centerX = fit.x + (bounds.x + bounds.width / 2) * fit.scale;
  const feetY = fit.y + (bounds.y + bounds.height) * fit.scale;
  const scale = fit.scale * zoom;
  return {
    scale,
    x: centerX - (bounds.x + bounds.width / 2) * scale,
    y: feetY - (bounds.y + bounds.height) * scale,
  };
}
