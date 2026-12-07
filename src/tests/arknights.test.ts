import { describe, expect, test } from "bun:test";
import {
  ARK_MODELS,
  arkFolderFromPath,
  arkItems,
  arkLabel,
  arknightsPath,
  arkSubForEntry,
  arkUrls,
  parseArkManifest,
} from "../spine/arknights";
import { decodePersona, encodePersona } from "../spine/persona";

const RAW = {
  storageDirectory: { Operator: "models", Enemy: "models_enemies", DynIllust: "models_illust" },
  data: {
    "002_amiya": {
      assetId: "build_char_002_amiya",
      type: "Operator",
      style: "BuildingDefault",
      name: "Amiya",
      appellation: "Amiya",
      skinGroupId: "DEFAULT",
      skinGroupName: "Default",
      sortTags: ["Operator", "Rarity_5"],
      assetList: {
        ".atlas": "build_char_002_amiya.atlas",
        ".png": "build_char_002_amiya.png",
        ".skel": "build_char_002_amiya.skel",
      },
    },
    "002_amiya_epoque#4": {
      assetId: "build_char_002_amiya_epoque#4",
      type: "Operator",
      style: "BuildingSkin",
      name: "Amiya",
      appellation: "Amiya",
      skinGroupId: "2020#sale",
      skinGroupName: "Epoque #4",
      sortTags: ["Operator", "Rarity_5", "Skinned"],
      assetList: {
        ".atlas": "build_char_002_amiya_epoque#4.atlas",
        ".png": "build_char_002_amiya_epoque#4.png",
        ".skel": "build_char_002_amiya_epoque#4.skel",
      },
    },
    "10001_trslim": {
      assetId: "enemy_10001_trslim",
      type: "Enemy",
      style: null as string | null,
      name: "Originium Slug",
      appellation: "",
      skinGroupId: "",
      skinGroupName: "",
      sortTags: ["Enemy", "EnemyNormal"],
      assetList: { ".atlas": "e1.atlas", ".skel": "e1.skel" },
    },
    "10003_trwlpl": {
      assetId: "enemy_10003_trwlpl",
      type: "Enemy",
      style: null as string | null,
      name: "Shielded Runner",
      appellation: "",
      skinGroupId: "",
      skinGroupName: "",
      sortTags: ["Enemy", "EnemyElite"],
      assetList: { ".atlas": "e2.atlas", ".skel": "e2.skel" },
    },
    "10004_boss": {
      assetId: "enemy_10004_boss",
      type: "Enemy",
      style: null as string | null,
      name: "Big Boss",
      appellation: "",
      skinGroupId: "",
      skinGroupName: "",
      sortTags: ["Enemy", "EnemyBoss"],
      assetList: { ".atlas": "e3.atlas", ".skel": "e3.skel" },
    },
    dyn_illust_1012_skadi2: {
      assetId: "dyn_illust_1012_skadi2",
      type: "DynIllust",
      style: null as string | null,
      name: "Skadi",
      appellation: "Skadi the Corrupting Heart",
      skinGroupId: "DEFAULT",
      skinGroupName: "Default",
      sortTags: ["Operator", "Special", "Rarity_6", "DynIllust"],
      assetList: { ".atlas": "i.atlas", ".skel": "i.skel" },
    },
    "bad folder": { type: "Operator", style: "BuildingDefault", assetList: { ".atlas": "x.atlas", ".skel": "x.skel" } },
    "no-files": { type: "Operator", style: "BuildingDefault", assetList: { ".atlas": "a.atlas" } },
    "bad-type": { type: "Boss", assetList: { ".atlas": "a.atlas", ".skel": "a.skel" } },
  },
};

const manifest = parseArkManifest(RAW);

describe("Arknights manifest", () => {
  test("keeps renderable entries and drops invalid folders/types/files", () => {
    expect(Object.keys(manifest.data)).toEqual([
      "002_amiya",
      "002_amiya_epoque#4",
      "10001_trslim",
      "10003_trwlpl",
      "10004_boss",
      "dyn_illust_1012_skadi2",
    ]);
    expect(manifest.storageDirectory.Operator).toBe("models");
    expect(manifest.storageDirectory.DynIllust).toBe("models_illust");
  });

  test("labels carry the skin and enemy tier", () => {
    expect(arkLabel(manifest.data["002_amiya"])).toBe("Amiya");
    expect(arkLabel(manifest.data["002_amiya_epoque#4"])).toBe("Amiya - Epoque #4");
    expect(arkLabel(manifest.data["10003_trwlpl"])).toBe("Shielded Runner [Elite]");
    expect(arkLabel(manifest.data.dyn_illust_1012_skadi2)).toBe("Skadi the Corrupting Heart (illustration)");
  });

  test("sub-filters follow styles and enemy tags", () => {
    expect(arkSubForEntry(manifest.data["002_amiya"])).toBe("default");
    expect(arkSubForEntry(manifest.data["002_amiya_epoque#4"])).toBe("skins");
    expect(arkSubForEntry(manifest.data["10001_trslim"])).toBe("normal");
    expect(arkSubForEntry(manifest.data["10003_trwlpl"])).toBe("elite");
    expect(arkSubForEntry(manifest.data["10004_boss"])).toBe("boss");
    expect(arkSubForEntry(manifest.data.dyn_illust_1012_skadi2)).toBe("all");
  });
});

describe("Arknights picker", () => {
  test("filters by category and subcategory, then by query", () => {
    expect(arkItems(manifest, "operator", "all").map((item) => item.folder)).toEqual([
      "002_amiya",
      "002_amiya_epoque#4",
    ]);
    expect(arkItems(manifest, "operator", "default").map((item) => item.folder)).toEqual(["002_amiya"]);
    expect(arkItems(manifest, "operator", "skins").map((item) => item.folder)).toEqual(["002_amiya_epoque#4"]);
    expect(arkItems(manifest, "enemy", "normal").map((item) => item.folder)).toEqual(["10001_trslim"]);
    expect(arkItems(manifest, "enemy", "elite").map((item) => item.folder)).toEqual(["10003_trwlpl"]);
    expect(arkItems(manifest, "enemy", "boss").map((item) => item.folder)).toEqual(["10004_boss"]);
    expect(arkItems(manifest, "illust", "all").map((item) => item.folder)).toEqual(["dyn_illust_1012_skadi2"]);
    expect(arkItems(manifest, "operator", "all", "epoque").map((item) => item.folder)).toEqual([
      "002_amiya_epoque#4",
    ]);
    expect(arkItems(manifest, "operator", "all", "002").length).toBe(2);
    expect(arkItems(manifest, "illust", "all", "skadi").length).toBe(1);
  });
});

describe("Arknights URLs and personas", () => {
  test("every segment is percent-encoded, including the skin's `#`", () => {
    const urls = arkUrls("002_amiya_epoque#4", manifest.data["002_amiya_epoque#4"], manifest.storageDirectory);
    expect(urls.skel).toBe(
      `${ARK_MODELS}models/002_amiya_epoque%234/build_char_002_amiya_epoque%234.skel`,
    );
    expect(urls.atlas).toBe(
      `${ARK_MODELS}models/002_amiya_epoque%234/build_char_002_amiya_epoque%234.atlas`,
    );
  });

  test("the persona path round-trips with the folder as its identity", () => {
    const path = arknightsPath("002_amiya_epoque#4");
    expect(path).toBe("arknights/002_amiya_epoque~4");
    expect(arkFolderFromPath(path)).toBe("002_amiya_epoque#4");
    expect(arkFolderFromPath("spine/idols/stand/1040260010/")).toBeNull();
    const wire = encodePersona({ path, body: "Default", overlays: [] });
    expect(wire).toBe("sc:arknights/002_amiya_epoque~4:Default");
    expect(decodePersona(wire)).toEqual({
      enzaId: "002_amiya_epoque#4",
      path,
      body: "Default",
      overlays: [],
      zoom: 100,
    });
  });
});
