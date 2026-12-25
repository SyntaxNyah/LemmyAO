import { describe, expect, test } from "bun:test";
import { modelFormat } from "../core/character";

describe("modelFormat", () => {
  test("a .pmx model is Babylon/MMD", () => {
    expect(modelFormat("apollo.pmx")).toBe("mmd");
    expect(modelFormat("Model.PMX")).toBe("mmd");
  });

  test("spine models are no longer recognised", () => {
    expect(modelFormat("data.json")).toBeNull();
    expect(modelFormat("  DATA.JSON  ")).toBeNull();
    expect(modelFormat("shinycolors:1040260010")).toBeNull();
    expect(modelFormat("ShinyColors:26")).toBeNull();
    expect(modelFormat("shinycolors:spine/idols/stand/1040260010/")).toBeNull();
  });

  test("anything else keeps the 2D sprites", () => {
    expect(modelFormat("")).toBeNull();
    expect(modelFormat("normal.png")).toBeNull();
    expect(modelFormat("model.skel")).toBeNull();
  });
});
