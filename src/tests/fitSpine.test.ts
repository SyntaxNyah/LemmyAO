import { describe, expect, test } from "bun:test";
import { computeSpineFit } from "../spine/fit";

describe("computeSpineFit", () => {
  test("contain fits the whole pose inside the viewport with the margin", () => {
    const fit = computeSpineFit({ x: 0, y: 0, width: 200, height: 400 }, 400, 300);
    expect(fit).not.toBeNull();
    // Height-limited: 300 / 400 * 0.92.
    expect(fit!.scale).toBeCloseTo(0.69, 10);
    // Centered both ways.
    expect(fit!.x).toBeCloseTo((400 - 200 * 0.69) / 2, 10);
    expect(fit!.y).toBeCloseTo((300 - 400 * 0.69) / 2, 10);
  });

  test("contain shrinks a wide pose so its width also fits", () => {
    const fit = computeSpineFit({ x: 0, y: 0, width: 800, height: 400 }, 400, 300);
    // Width-limited: 400 / 800 * 0.92, smaller than the height fit.
    expect(fit!.scale).toBeCloseTo(0.46, 10);
  });

  test("height mode fills the viewport height and bottom-anchors the feet", () => {
    const fit = computeSpineFit({ x: 0, y: 0, width: 200, height: 400 }, 400, 300, 0.98, "height");
    expect(fit).not.toBeNull();
    expect(fit!.scale).toBeCloseTo((300 / 400) * 0.98, 10);
    // Feet on the bottom edge: bottom of the bounds maps to y = height.
    expect(fit!.y + (0 + 400) * fit!.scale).toBeCloseTo(300, 10);
    // Still horizontally centered.
    expect(fit!.x).toBeCloseTo((400 - 200 * fit!.scale) / 2, 10);
  });

  test("height mode keeps a wide pose at full height and crops it instead", () => {
    const fit = computeSpineFit({ x: 0, y: 0, width: 800, height: 400 }, 400, 300, 0.98, "height");
    // Same scale as the narrow pose above: the width no longer shrinks it.
    expect(fit!.scale).toBeCloseTo((300 / 400) * 0.98, 10);
    // Centered horizontally, so equal amounts crop on both sides.
    expect(fit!.x).toBeCloseTo((400 - 800 * fit!.scale) / 2, 10);
  });

  test("bounds offsets are respected", () => {
    const fit = computeSpineFit({ x: -50, y: 20, width: 200, height: 400 }, 400, 300, 1, "height");
    expect(fit!.x).toBeCloseTo((400 - 200 * fit!.scale) / 2 + 50 * fit!.scale, 10);
    expect(fit!.y).toBeCloseTo(300 - (20 + 400) * fit!.scale, 10);
  });

  test("degenerate sizes are rejected or clamped", () => {
    expect(computeSpineFit({ x: 0, y: 0, width: 0, height: 0 }, 0, 0)).toBeNull();
    expect(computeSpineFit({ x: 0, y: 0, width: 100, height: 100 }, Number.NaN, 300)).toBeNull();
  });
});
