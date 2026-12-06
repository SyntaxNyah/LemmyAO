import { describe, expect, test } from "bun:test";
import {
  dressLabel,
  dresslistUrl,
  fetchIdollist,
  findIdolByName,
  idolIdFromEnzaId,
  idolLabel,
  parseDresslist,
  parseIdollist,
  parseShinyModel,
  resolveShinyCostume,
  spineDataUrls,
  fetchDresslist,
} from "../spine/shinycolors";

// Shaped like the real API: an array of costumes, each with asset groups.
const RESPONSE = [
  {
    exist: true,
    assets: {
      idols: [
        { path: "spine/idols/cb/1040260010/", type: "cb" },
        { path: "spine/idols/stand/1040260010/", type: "stand" },
      ],
      awake_idols: [{ path: "spine/awake_idols/stand_costume/1040260050/", type: "stand_costume" }],
    },
    idolId: 26,
    dressName: "【broken shout】斑鳩ルカ",
    enzaId: "1040260010",
    dressType: "P_SSR",
  },
  {
    exist: false,
    assets: { idols: [{ path: "spine/idols/stand/gone/", type: "stand" }] },
    dressName: "Missing",
    enzaId: "gone",
  },
  {
    exist: true,
    assets: { support_idols: [{ path: "spine/support_idols/picture_motion/2050260010/", type: "picture_motion" }] },
    dressName: "【CoMEDY】",
    enzaId: "2050260010",
  },
  { exist: true, assets: {}, dressName: "No assets", enzaId: "empty" },
];

describe("dresslistUrl", () => {
  test("builds the API URL for a numeric idol ID", () => {
    expect(dresslistUrl(26)).toBe("https://api.shinycolors.moe/spine/dresslist?idolId=26");
    expect(dresslistUrl(" 26 ")).toBe("https://api.shinycolors.moe/spine/dresslist?idolId=26");
  });

  test("rejects anything that isn't a number", () => {
    expect(() => dresslistUrl("luca")).toThrow();
    expect(() => dresslistUrl("26; drop table")).toThrow();
    expect(() => dresslistUrl("")).toThrow();
  });
});

describe("parseDresslist", () => {
  test("flattens every asset group and skips missing costumes", () => {
    const entries = parseDresslist(RESPONSE);
    expect(entries.map((entry) => entry.dressName)).toEqual([
      "【broken shout】斑鳩ルカ",
      "【CoMEDY】",
    ]);
    expect(entries[0].assets.map((asset) => asset.type)).toEqual(["cb", "stand", "stand_costume"]);
    expect(entries[1].assets).toEqual([
      { path: "spine/support_idols/picture_motion/2050260010/", type: "picture_motion" },
    ]);
  });

  test("rejects a non-list response", () => {
    expect(() => parseDresslist({ exist: false })).toThrow();
    expect(() => parseDresslist(null)).toThrow();
  });
});

describe("spineDataUrls", () => {
  test("appends the three data files under the same-origin proxy", () => {
    expect(spineDataUrls("spine/idols/stand/1040260010/")).toEqual({
      json: "/shinycolors/spine/idols/stand/1040260010/data.json",
      atlas: "/shinycolors/spine/idols/stand/1040260010/data.atlas",
      png: "/shinycolors/spine/idols/stand/1040260010/data.png",
    });
  });

  test("tolerates a leading slash and a missing trailing one", () => {
    expect(spineDataUrls("/spine/idols/cb/1").json).toBe("/shinycolors/spine/idols/cb/1/data.json");
  });

  test("refuses paths that could escape the proxy root", () => {
    expect(() => spineDataUrls("spine/../../etc/")).toThrow();
    expect(() => spineDataUrls("")).toThrow();
  });
});

describe("dressLabel", () => {
  test("names the known costume types", () => {
    expect(dressLabel("stand")).toBe("Stand");
    expect(dressLabel("stand_costume")).toBe("Stand costume");
    expect(dressLabel("cb")).toBe("Chibi");
    expect(dressLabel("cb_costume")).toBe("Chibi costume");
  });

  test("degrades to readable text for unknown types", () => {
    expect(dressLabel("picture_motion")).toBe("Picture");
    expect(dressLabel("weird_type")).toBe("weird type");
  });
});

describe("fetchDresslist", () => {
  test("parses the fetched response through the injected fetcher", async () => {
    const fetcher = async (url: string) => {
      expect(url).toContain("idolId=26");
      return new Response(JSON.stringify(RESPONSE));
    };
    const entries = await fetchDresslist(26, { cacheStorage: null, fetch: fetcher });
    expect(entries).toHaveLength(2);
  });
});

describe("parseIdollist", () => {
  const IDOLS = [
    { idolId: 1, idolName: "櫻木真乃", nickName: "mano" },
    { idolId: 26, idolName: "斑鳩ルカ", nickName: "luca" },
    { idolId: "x", idolName: "No ID" },
    null,
  ];

  test("keeps the named idols with usable IDs", () => {
    expect(parseIdollist(IDOLS)).toEqual([
      { idolId: "1", name: "櫻木真乃", nick: "mano" },
      { idolId: "26", name: "斑鳩ルカ", nick: "luca" },
    ]);
  });

  test("rejects a non-list response", () => {
    expect(() => parseIdollist({})).toThrow();
  });
});

describe("idolLabel", () => {
  test("romaji nickname first, Japanese name second", () => {
    expect(idolLabel({ nick: "luca", name: "斑鳩ルカ" })).toBe("luca/斑鳩ルカ");
  });

  test("falls back to whichever part exists", () => {
    expect(idolLabel({ nick: "", name: "斑鳩ルカ" })).toBe("斑鳩ルカ");
    expect(idolLabel({ nick: "luca", name: "" })).toBe("luca");
    expect(idolLabel({ nick: "", name: "" })).toBe("");
  });

  test("doesn't repeat a name that serves as both", () => {
    expect(idolLabel({ nick: "Luca", name: "luca" })).toBe("luca");
  });
});

describe("findIdolByName", () => {
  const IDOLS = [
    { idolId: "26", name: "斑鳩ルカ", nick: "luca" },
    { idolId: "1", name: "櫻木真乃", nick: "mano" },
  ];

  test("matches a character folder against the nick or the full name", () => {
    expect(findIdolByName(IDOLS, "Luca")?.idolId).toBe("26");
    expect(findIdolByName(IDOLS, "斑鳩ルカ")?.idolId).toBe("26");
  });

  test("no match or empty name returns null", () => {
    expect(findIdolByName(IDOLS, "phoenix")).toBeNull();
    expect(findIdolByName(IDOLS, "")).toBeNull();
    expect(findIdolByName([], "luca")).toBeNull();
  });
});

describe("fetchIdollist", () => {
  test("fetches the roster through the injected fetcher", async () => {
    const fetcher = async (url: string) => {
      expect(url).toBe("https://api.shinycolors.moe/spine/idollist");
      return new Response(JSON.stringify([{ idolId: 26, idolName: "Luca", nickName: "luca" }]));
    };
    expect(await fetchIdollist({ cacheStorage: null, fetch: fetcher })).toEqual([
      { idolId: "26", name: "Luca", nick: "luca" },
    ]);
  });
});

describe("parseShinyModel", () => {
  test("accepts an enza ID, an idol ID and a costume path", () => {
    expect(parseShinyModel("shinycolors:1040260010")).toEqual({ kind: "enza", enzaId: "1040260010" });
    expect(parseShinyModel("ShinyColors:26")).toEqual({ kind: "idol", idolId: "26" });
    expect(parseShinyModel("shinycolors:spine/idols/stand/1040260010/")).toEqual({
      kind: "path",
      path: "spine/idols/stand/1040260010/",
    });
  });

  test("rejects anything else", () => {
    expect(parseShinyModel("data.json")).toBeNull();
    expect(parseShinyModel("shinycolors:")).toBeNull();
    expect(parseShinyModel("shinycolors:luca")).toBeNull();
  });
});

describe("idolIdFromEnzaId", () => {
  test("reads the idol number embedded in a costume ID", () => {
    expect(idolIdFromEnzaId("1040260010")).toBe("26");
    expect(idolIdFromEnzaId("3000260550")).toBe("26");
    expect(idolIdFromEnzaId("2040260070")).toBe("26");
    expect(idolIdFromEnzaId("1040010010")).toBe("1");
  });

  test("refuses junk", () => {
    expect(idolIdFromEnzaId("123")).toBeNull();
    expect(idolIdFromEnzaId("1040000010")).toBeNull();
    expect(idolIdFromEnzaId("")).toBeNull();
  });
});

describe("resolveShinyCostume", () => {
  const SHINY_LIST = [
    {
      exist: true,
      assets: {
        idols: [
          { path: "spine/idols/cb/1040260010/", type: "cb" },
          { path: "spine/idols/stand/1040260010/", type: "stand" },
        ],
        awake_idols: [{ path: "spine/awake_idols/stand_costume/1040260050/", type: "stand_costume" }],
      },
      dressName: "First dress",
      enzaId: "1040260010",
    },
    {
      exist: true,
      assets: { idols: [{ path: "spine/idols/stand/1040260020/", type: "stand" }] },
      dressName: "Second dress",
      enzaId: "1040260020",
    },
  ];
  const fetcher = async () => new Response(JSON.stringify(SHINY_LIST));

  test("an enza ID resolves to that exact costume's stand folder", async () => {
    const costume = await resolveShinyCostume("shinycolors:1040260010", { cacheStorage: null, fetch: fetcher });
    expect(costume.path).toBe("spine/idols/stand/1040260010/");
    expect(costume.urls.json).toBe("/shinycolors/spine/idols/stand/1040260010/data.json");
    expect(costume.dressName).toBe("First dress");
  });

  test("an idol ID resolves to the first stand costume on the list", async () => {
    const costume = await resolveShinyCostume("shinycolors:26", { cacheStorage: null, fetch: fetcher });
    expect(costume.path).toBe("spine/idols/stand/1040260010/");
  });

  test("a costume path form needs no API call", async () => {
    const costume = await resolveShinyCostume("shinycolors:/spine/idols/stand_costume/999/", {
      cacheStorage: null,
      fetch: async () => {
        throw new Error("should not fetch");
      },
    });
    expect(costume.urls.atlas).toBe("/shinycolors/spine/idols/stand_costume/999/data.atlas");
  });

  test("unknown costumes fail with a readable error", async () => {
    await expect(
      resolveShinyCostume("shinycolors:9999999999", { cacheStorage: null, fetch: fetcher }),
    ).rejects.toThrow("no costume");
  });
});
