import { describe, test, expect } from "bun:test";
import {
  nikkeCostumePath,
  nikkeUrls,
  parseNikkeManifest,
  parseNikkeModel,
  parseNikkePath,
  resolveNikkeCostume,
} from "../spine/nikke";

describe("parseNikkeManifest", () => {
  test("keeps valid unique costumes, fills missing names and sorts them", () => {
    const list = parseNikkeManifest([
      { name: "Rapi", id: "c010" },
      { name: "Rapi White Promise", id: "c010_02", version: 4.1 },
      { name: "Rapi again", id: "C010" },
      { name: "Bad", id: "../etc" },
      { name: "Bad2", id: "" },
      { id: "c011" },
      7,
    ]);
    expect(list.map((costume) => costume.id)).toEqual(["c011", "c010", "c010_02"]);
    expect(list.find((costume) => costume.id === "c010")?.name).toBe("Rapi");
    expect(list.find((costume) => costume.id === "c010_02")?.version).toBe("4.1");
    expect(list.find((costume) => costume.id === "c011")?.name).toBe("c011");
    expect(list.find((costume) => costume.id === "c011")?.version).toBe("4.0");
  });

  test("tolerates non-array values", () => {
    expect(parseNikkeManifest(null)).toEqual([]);
    expect(parseNikkeManifest({})).toEqual([]);
    expect(parseNikkeManifest("nope")).toEqual([]);
  });
});

describe("Nikke costume paths", () => {
  test("builds and parses full, aim and cover paths", () => {
    expect(nikkeCostumePath("c010")).toBe("nikke/c010/c010_00");
    expect(nikkeCostumePath("c010", "aim")).toBe("nikke/c010/aim/c010_aim_00");
    expect(nikkeCostumePath("c010", "cover")).toBe("nikke/c010/cover/c010_cover_00");
    expect(parseNikkePath("nikke/c010/c010_00")).toEqual({ id: "c010", pose: "full", stem: "c010_00" });
    expect(parseNikkePath("nikke/c010/aim/c010_aim_00")).toEqual({ id: "c010", pose: "aim", stem: "c010_aim_00" });
  });

  test("rejects malformed paths", () => {
    expect(parseNikkePath("spine/idols/stand/1040260010/")).toBeNull();
    expect(parseNikkePath("nikke/c010")).toBeNull();
    expect(parseNikkePath("nikke/c010/sideways/c010_x")).toBeNull();
    expect(parseNikkePath("nikke//c010_00")).toBeNull();
    expect(() => nikkeCostumePath("../etc")).toThrow();
  });

  test("builds the skeleton and atlas URLs on the Nikke host", () => {
    expect(nikkeUrls("nikke/c010/c010_00")).toEqual({
      skel: "https://nikke-db-legacy.pages.dev/l2d/c010/c010_00.skel",
      atlas: "https://nikke-db-legacy.pages.dev/l2d/c010/c010_00.atlas",
    });
    expect(nikkeUrls("nikke/c010/aim/c010_aim_00").skel).toBe(
      "https://nikke-db-legacy.pages.dev/l2d/c010/aim/c010_aim_00.skel",
    );
  });
});

describe("parseNikkeModel / resolveNikkeCostume", () => {
  test("parses char.ini specs and resolves their URLs", () => {
    expect(parseNikkeModel("nikke:c010")).toEqual({ id: "c010", pose: "full" });
    expect(parseNikkeModel("NIKKE:c010/aim")).toEqual({ id: "c010", pose: "aim" });
    expect(parseNikkeModel("shinycolors:1040260010")).toBeNull();
    expect(parseNikkeModel("nikke:c010/sideways")).toBeNull();
    expect(parseNikkeModel("nikke:")).toBeNull();

    const costume = resolveNikkeCostume("nikke:c010/cover");
    expect(costume.path).toBe("nikke/c010/cover/c010_cover_00");
    expect(costume.urls.atlas).toContain("/l2d/c010/cover/c010_cover_00.atlas");

    // Persona paths resolve too (the court streams them as-is).
    expect(resolveNikkeCostume("nikke/c010/aim/c010_aim_00").urls.skel).toBe(
      "https://nikke-db-legacy.pages.dev/l2d/c010/aim/c010_aim_00.skel",
    );
  });
});
