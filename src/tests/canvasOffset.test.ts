import { describe, expect, test } from "bun:test";
import { canvasEscapeOffset } from "../viewport/spine/canvasOffset";

describe("canvasEscapeOffset", () => {
  test("no offset leaves the canvas at the default position", () => {
    expect(canvasEscapeOffset(undefined, undefined)).toEqual({ left: "0", top: "0" });
    expect(canvasEscapeOffset("0%", "0%")).toEqual({ left: "0", top: "0" });
  });

  test("negates the slot's inline percentages", () => {
    expect(canvasEscapeOffset("0%", "16%")).toEqual({ left: "0", top: "-16%" });
    expect(canvasEscapeOffset("400%", "-20%")).toEqual({ left: "-400%", top: "20%" });
  });

  test("side slots keep the canvas over the window too", () => {
    // Witness/pro slots sit one/two windows to the right.
    expect(canvasEscapeOffset("200%", "0%").left).toBe("-200%");
    expect(canvasEscapeOffset("416%", "16%")).toEqual({ left: "-416%", top: "-16%" });
  });
});
