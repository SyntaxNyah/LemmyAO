import { beforeEach, describe, expect, test } from "bun:test";
import {
  emptyWardrobe,
  folderFor,
  getWardrobe,
  normalizeWardrobe,
  parseWardrobeText,
  setWardrobe,
  wardrobeCharacters,
  wardrobeFileText,
} from "../core/wardrobe";

beforeEach(() => localStorage.clear());

describe("wardrobe data", () => {
  test("normalizes folders, colors and character names", () => {
    const data = normalizeWardrobe({
      sort: "custom",
      folders: [
        { id: "a", name: "  Heroes ", color: "#ABCDEF", characters: [" Phoenix ", "phoenix", 7] },
        { name: "", color: "not-a-color", characters: ["edgeworth"] },
      ],
    });
    expect(data?.sort).toBe("custom");
    expect(data?.folders[0]).toMatchObject({ id: "a", name: "Heroes", color: "#abcdef", characters: ["phoenix"] });
    expect(data?.folders[1].name).toBe("Folder 2");
    expect(data?.folders[1].color).toBe("#6d8cff");
    expect(data?.folders[1].id).toBe("folder-2");
    expect(normalizeWardrobe(null)).toBeNull();
  });

  test("is cached per server and keeps sort order", () => {
    const a = { ...emptyWardrobe("custom"), folders: [{ id: "a", name: "A", color: "#6d8cff", characters: ["phoenix"] }] };
    setWardrobe("https://a.example/", a);
    expect(getWardrobe("https://a.example/").folders[0].name).toBe("A");
    expect(getWardrobe("https://b.example/").folders).toEqual([]);
    expect(getWardrobe("https://a.example/").sort).toBe("custom");
  });

  test("finds a filed character and lists every filed name", () => {
    const data = { ...emptyWardrobe(), folders: [{ id: "a", name: "A", color: "#6d8cff", characters: ["phoenix", "edgeworth"] }] };
    expect(folderFor(data, "Phoenix")?.id).toBe("a");
    expect(folderFor(data, "Maya")).toBeUndefined();
    expect(wardrobeCharacters(data)).toEqual(["phoenix", "edgeworth"]);
  });

  test("imports a plain JSON list of favourite names", () => {
    const imported = parseWardrobeText(JSON.stringify(["Phoenix", " edgeworth ", "phoenix"]));
    expect(imported.favourites).toEqual(["phoenix", "edgeworth"]);
    expect(imported.wardrobe.folders).toEqual([]);
  });

  test("imports a wardrobe file and a layout wardrobe", () => {
    const file = wardrobeFileText({
      ...emptyWardrobe("custom"),
      folders: [{ id: "a", name: "Heroes", color: "#ff8f5e", characters: ["phoenix"] }],
    });
    const imported = parseWardrobeText(file);
    expect(imported.favourites).toEqual(["phoenix"]);
    expect(imported.wardrobe.folders[0]).toMatchObject({ name: "Heroes", color: "#ff8f5e" });
    expect(imported.wardrobe.sort).toBe("custom");

    const layoutImport = parseWardrobeText(
      JSON.stringify({ favouriteCharacters: ["maya"], wardrobe: imported.wardrobe }),
    );
    expect(layoutImport.favourites).toEqual(["maya", "phoenix"]);
    expect(layoutImport.wardrobe.folders).toHaveLength(1);
  });

  test("rejects files with neither favourites nor a wardrobe", () => {
    expect(() => parseWardrobeText("{")).toThrow("valid JSON");
    expect(() => parseWardrobeText("{}")).toThrow("wardrobe");
  });
});
