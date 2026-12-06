import { describe, expect, test } from "bun:test";
import {
  dressLabel,
  dresslistUrl,
  parseDresslist,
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
