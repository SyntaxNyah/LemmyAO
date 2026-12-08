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
 * The chatbox's top edge as a fraction of the stage height. Shared by the
 * courtroom and the Live2D preview so both frame a persona identically.
 * Clamped into the visible band so odd layouts still yield a sane pivot.
 */
export function chatboxFloorRatio(
  stage: HTMLElement,
  chatbox: HTMLElement | null = typeof document === "undefined"
    ? null
    : document.getElementById("client_chatcontainer"),
  height = stage.clientHeight || stage.getBoundingClientRect().height || 0,
): number | undefined {
  if (!height || !chatbox) return undefined;
  const boxRect = chatbox.getBoundingClientRect();
  if (!Number.isFinite(boxRect.height) || boxRect.height <= 0) return undefined;
  const stageRect = stage.getBoundingClientRect();
  const floor = boxRect.top - stageRect.top;
  if (!Number.isFinite(floor)) return undefined;
  return Math.min(1, Math.max(0.4, floor / height));
}

/**
 * The chatbox's top edge in canvas pixels: the visible bottom of the stage.
 * Persona zoom pivots on this line instead of the canvas bottom, which sits
 * behind the textbox — otherwise the first stretch of zoom happens where
 * nobody can see it. Returns undefined (feet-pivot fallback) when the box
 * isn't rendered or has no layout.
 *
 * `chatbox` is injectable for tests; callers in the page can omit it and get
 * `#client_chatcontainer`.
 */
export function chatboxFloor(
  canvas: HTMLElement,
  chatbox: HTMLElement | null = typeof document === "undefined"
    ? null
    : document.getElementById("client_chatcontainer"),
): number | undefined {
  const height = canvas.clientHeight || (canvas as HTMLCanvasElement).height || 0;
  const ratio = chatboxFloorRatio(canvas, chatbox, height);
  return ratio === undefined ? undefined : ratio * height;
}

/**
 * Pans a fitted transform by a Position-pad offset (percent of the stage).
 * Spine canvases always cover the whole stage and the offset is applied as a
 * render translation: moving the canvas itself would slide its drawing edge
 * into the rig and slice it (the hard horizontal cut the courtroom canvas was
 * fixed against).
 */
export function panSpineTransform<T extends { x: number; y: number }>(
  fit: T,
  width: number,
  height: number,
  offset: { x?: number; y?: number } | null | undefined,
): T {
  const x = Number(offset?.x ?? 0) || 0;
  const y = Number(offset?.y ?? 0) || 0;
  return { ...fit, x: fit.x + (x / 100) * width, y: fit.y + (y / 100) * height };
}

/** Preview inspection camera limits (the sent persona zoom is separate). */
export const CAMERA_ZOOM_MIN = 0.25;
export const CAMERA_ZOOM_MAX = 8;

/** A preview inspection camera: zoom about its anchor plus a pixel pan. */
export interface SpineCamera {
  scale: number;
  x: number;
  y: number;
}

/** Clamps a camera zoom factor into the inspection range (1 when unusable). */
export function clampCameraZoom(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.min(CAMERA_ZOOM_MAX, Math.max(CAMERA_ZOOM_MIN, value));
}

/** Composes a fitted transform with the inspection camera (zoom, then pan). */
export function cameraTransform(fit: SpineTransform, camera: SpineCamera): SpineTransform {
  return { scale: fit.scale * camera.scale, x: fit.x + camera.x, y: fit.y + camera.y };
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

