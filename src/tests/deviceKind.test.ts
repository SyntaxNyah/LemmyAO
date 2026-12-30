import { describe, expect, test } from "bun:test";
import { deviceKind } from "../ui/client/deviceKind";
import { withPointer } from "./pointerFixture";

describe("layout device kind", () => {
  test("a mouse or trackpad is a desktop browser", () => {
    withPointer("fine", () => expect(deviceKind()).toBe("desktop"));
  });

  test("a touch screen keeps the touch layout", () => {
    withPointer("coarse", () => expect(deviceKind()).toBe("touch"));
  });

  test("a device that reports no pointer at all keeps the touch layout", () => {
    withPointer("none", () => expect(deviceKind()).toBe("touch"));
  });
});