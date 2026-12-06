import { describe, expect, test } from "bun:test";
import { modelFormat } from "../core/character";

describe("modelFormat", () => {
  test("a .pmx model is Babylon/MMD", () => {
    expect(modelFormat("apollo.pmx")).toBe("mmd");
    expect(modelFormat("Model.PMX")).toBe("mmd");
  });

  test("a .json model is a spine skeleton", () => {
    expect(modelFormat("data.json")).toBe("spine");
    expect(modelFormat("  DATA.JSON  ")).toBe("spine");
  });

  test("anything else keeps the 2D sprites", () => {
    expect(modelFormat("")).toBeNull();
    expect(modelFormat("normal.png")).toBeNull();
    expect(modelFormat("model.skel")).toBeNull();
  });
});
