import { describe, expect, test } from "bun:test";
import {
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  cameraTransform,
  chatboxFloor,
  chatboxFloorRatio,
  clampCameraZoom,
  panSpineTransform,
  zoomAboutPivot,
  zoomSpineTransform,
} from "../spine/zoom";

const BOUNDS = { x: -10, y: 20, width: 200, height: 400 };
const FIT = { scale: 0.5, x: 100, y: 50 };

/** Gives a happy-dom element a layout for the floor math. */
function place(el: HTMLElement, top: number, height: number, clientHeight?: number): void {
  const rect = {
    top,
    bottom: top + height,
    left: 0,
    right: 0,
    width: 0,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
  Object.defineProperty(el, "getBoundingClientRect", { value: () => rect });
  if (clientHeight !== undefined) Object.defineProperty(el, "clientHeight", { value: clientHeight });
}

describe("zoomAboutPivot", () => {
  test("zoom 1 is an exact no-op", () => {
    expect(zoomAboutPivot(FIT, 120, 200, 1)).toEqual(FIT);
  });

  test("the pivot point stays fixed while everything scales around it", () => {
    const zoomed = zoomAboutPivot(FIT, 120, 200, 2);
    expect(zoomed.scale).toBeCloseTo(FIT.scale * 2, 10);
    // The same local point under both fits must land on the pivot.
    expect((120 - FIT.x) / FIT.scale).toBeCloseTo((120 - zoomed.x) / zoomed.scale, 10);
    expect((200 - FIT.y) / FIT.scale).toBeCloseTo((200 - zoomed.y) / zoomed.scale, 10);
  });

  test("unusable zooms leave the fit untouched", () => {
    expect(zoomAboutPivot(FIT, 120, 200, 0)).toEqual(FIT);
    expect(zoomAboutPivot(FIT, 120, 200, Number.NaN)).toEqual(FIT);
  });
});

describe("panSpineTransform", () => {
  test("a zero or missing offset is an exact no-op", () => {
    expect(panSpineTransform(FIT, 800, 600, { x: 0, y: 0 })).toEqual(FIT);
    expect(panSpineTransform(FIT, 800, 600, null)).toEqual(FIT);
    expect(panSpineTransform(FIT, 800, 600, undefined)).toEqual(FIT);
  });

  test("offsets are percentages of the stage, like the Position pad", () => {
    expect(panSpineTransform(FIT, 800, 600, { x: 50, y: -25 })).toEqual({
      scale: FIT.scale,
      x: FIT.x + 400,
      y: FIT.y - 150,
    });
  });

  test("garbage offsets do not move the fit", () => {
    expect(panSpineTransform(FIT, 800, 600, { x: Number.NaN, y: undefined })).toEqual(FIT);
  });
});

describe("cameraTransform / clampCameraZoom", () => {
  test("the inspection camera composes zoom and pan onto the fitted transform", () => {
    expect(cameraTransform(FIT, { scale: 2, x: 10, y: -20 })).toEqual({
      scale: FIT.scale * 2,
      x: FIT.x + 10,
      y: FIT.y - 20,
    });
  });

  test("camera zoom is clamped into the inspection range", () => {
    expect(clampCameraZoom(0.01)).toBe(CAMERA_ZOOM_MIN);
    expect(clampCameraZoom(100)).toBe(CAMERA_ZOOM_MAX);
    expect(clampCameraZoom(Number.NaN)).toBe(1);
    expect(clampCameraZoom(0)).toBe(1);
    expect(clampCameraZoom(1.5)).toBe(1.5);
  });
});

describe("chatboxFloor", () => {
  test("measures the chatbox top edge from the canvas top", () => {
    const canvas = document.createElement("canvas");
    place(canvas, 100, 0, 400);
    const chatbox = document.createElement("div");
    place(chatbox, 300, 80);
    expect(chatboxFloor(canvas, chatbox)).toBe(200);
  });

  test("clamps the pivot into the visible band", () => {
    const canvas = document.createElement("canvas");
    place(canvas, 100, 0, 400);
    const high = document.createElement("div");
    place(high, 120, 80); // 20px above the canvas: clamped to 40% of its height
    expect(chatboxFloor(canvas, high)).toBe(160);
    const low = document.createElement("div");
    place(low, 900, 80); // below the canvas: clamped to its bottom
    expect(chatboxFloor(canvas, low)).toBe(400);
  });

  test("a canvas without a CSS size falls back to its backing height", () => {
    const canvas = document.createElement("canvas");
    canvas.height = 250;
    place(canvas, 0, 0, 0);
    const chatbox = document.createElement("div");
    place(chatbox, 100, 50);
    expect(chatboxFloor(canvas, chatbox)).toBe(100);
  });

  test("missing layout falls back to the feet pivot", () => {
    const noHeight = document.createElement("canvas");
    noHeight.height = 0;
    place(noHeight, 0, 0, 0);
    const chatbox = document.createElement("div");
    place(chatbox, 100, 50);
    expect(chatboxFloor(noHeight, chatbox)).toBeUndefined();

    const visible = document.createElement("canvas");
    place(visible, 0, 0, 400);
    expect(chatboxFloor(visible, null)).toBeUndefined();

    const collapsed = document.createElement("div");
    place(collapsed, 200, 0);
    expect(chatboxFloor(visible, collapsed)).toBeUndefined();
  });
});

describe("zoomSpineTransform", () => {
  test("zoom 1 is an exact no-op", () => {
    expect(zoomSpineTransform(FIT, BOUNDS, 1)).toEqual(FIT);
  });

  test("zoom in keeps the horizontal center and feet line fixed", () => {
    const centerX = FIT.x + (BOUNDS.x + BOUNDS.width / 2) * FIT.scale;
    const feetY = FIT.y + (BOUNDS.y + BOUNDS.height) * FIT.scale;
    const zoomed = zoomSpineTransform(FIT, BOUNDS, 1.5);
    expect(zoomed.scale).toBeCloseTo(FIT.scale * 1.5, 10);
    expect(zoomed.x + (BOUNDS.x + BOUNDS.width / 2) * zoomed.scale).toBeCloseTo(centerX, 10);
    expect(zoomed.y + (BOUNDS.y + BOUNDS.height) * zoomed.scale).toBeCloseTo(feetY, 10);
  });

  test("zoom out also anchors at the feet", () => {
    const feetY = FIT.y + (BOUNDS.y + BOUNDS.height) * FIT.scale;
    const zoomed = zoomSpineTransform(FIT, BOUNDS, 0.5);
    expect(zoomed.scale).toBeCloseTo(FIT.scale * 0.5, 10);
    expect(zoomed.y + (BOUNDS.y + BOUNDS.height) * zoomed.scale).toBeCloseTo(feetY, 10);
  });

  test("unusable zooms leave the fit untouched", () => {
    expect(zoomSpineTransform(FIT, BOUNDS, 0)).toEqual(FIT);
    expect(zoomSpineTransform(FIT, BOUNDS, -2)).toEqual(FIT);
    expect(zoomSpineTransform(FIT, BOUNDS, Number.NaN)).toEqual(FIT);
  });
});

describe("chatboxFloorRatio", () => {
  test("returns the floor position as a fraction of the stage", () => {
    const stage = document.createElement("div");
    place(stage, 100, 400);
    const chatbox = document.createElement("div");
    place(chatbox, 300, 80);
    expect(chatboxFloorRatio(stage, chatbox)).toBe(0.5);
  });

  test("clamps into the visible band", () => {
    const stage = document.createElement("div");
    place(stage, 0, 400);
    const high = document.createElement("div");
    place(high, 10, 80);
    expect(chatboxFloorRatio(stage, high)).toBe(0.4);
    const low = document.createElement("div");
    place(low, 900, 80);
    expect(chatboxFloorRatio(stage, low)).toBe(1);
  });

  test("missing layout has no ratio", () => {
    const stage = document.createElement("div");
    place(stage, 0, 0);
    const chatbox = document.createElement("div");
    place(chatbox, 100, 50);
    expect(chatboxFloorRatio(stage, chatbox)).toBeUndefined();
    const visible = document.createElement("div");
    place(visible, 0, 400);
    expect(chatboxFloorRatio(visible, null)).toBeUndefined();
  });
});
