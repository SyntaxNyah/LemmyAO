import { describe, expect, test } from "bun:test";
import { zoomAboutPivot, zoomSpineTransform } from "../spine/zoom";

const BOUNDS = { x: -10, y: 20, width: 200, height: 400 };
const FIT = { scale: 0.5, x: 100, y: 50 };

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
