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
 * Applies a zoom factor to a fitted transform while keeping a chosen canvas
 * point fixed: `fit` maps the pose onto the canvas, and the result maps it
 * scaled by `zoom` around `(pivotX, pivotY)`. `zoom = 1` is an exact no-op.
 */
export function zoomAboutPivot(
  fit: SpineTransform,
  pivotX: number,
  pivotY: number,
  zoom: number,
): SpineTransform {
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom === 1) return fit;
  return {
    scale: fit.scale * zoom,
    x: pivotX - (pivotX - fit.x) * zoom,
    y: pivotY - (pivotY - fit.y) * zoom,
  };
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
  return zoomAboutPivot(
    fit,
    fit.x + (bounds.x + bounds.width / 2) * fit.scale,
    fit.y + (bounds.y + bounds.height) * fit.scale,
    zoom,
  );
}

