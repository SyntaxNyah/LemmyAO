import { describe, expect, test } from "bun:test";
import {
  TRICKCAL_FIX_MESSAGE,
  encodeTrickcalSegment,
  findTrickcalByName,
  parseTrickcalCharacters,
  parseTrickcalPath,
  probeTrickcalSkins,
  resolveTrickcalCostume,
  trickcalAssetUrls,
  trickcalFolder,
  trickcalItems,
  trickcalNeedsFixMessage,
  trickcalPath,
  trickcalSkinCandidates,
  type TrickcalCharacter,
} from "../spine/trickcal";

const character = (id: string, name: string): TrickcalCharacter => ({
  id,
  name,
  krName: "",
  rarity: "SSR",
  role: "DPS",
  element: "Magic",
  damage: "Magic",
  position: "Front",
  server: "",
  icon: "",
});

const VIVI = character("10061", "Vivi");
const DIVINE = character("176", "Vivi (Divine)");
const SWIM = character("10074", "Swimsuit Kommy");
const ANNETTE = character("91", "Annette");
const ED = character("10068", "ED");

describe("Trickcal names", () => {
  test("generic characters use name, nameSkin1, ...", () => {
    const skins = trickcalSkinCandidates(VIVI);
    expect(skins.slice(0, 6).map((skin) => skin.stem)).toEqual([
      "Vivi",
      "ViviSkin1",
      "ViviSkin2",
      "ViviSkin3",
      "ViviSkin4",
      "ViviSkin5",
    ]);
    expect(skins[0].label).toBe("Base");
  });

  test("variant names drop the parenthetical part", () => {
    const skins = trickcalSkinCandidates(DIVINE);
    expect(skins[0]).toMatchObject({ stem: "ViviDivine", label: "Skin 1" });
    expect(skins[1].stem).toBe("ViviDivineSkin1");
  });

  test("custom exceptions win over the generic rule", () => {
    expect(trickcalSkinCandidates(SWIM).map((skin) => skin.stem)).toEqual([
      "KommySwim",
      "KommySwimSkin1",
      "KommySwimSkin2",
      "KommySwimSkin3",
    ]);
    expect(trickcalSkinCandidates(ANNETTE)[0].stem).toBe("Arnet");
    expect(trickcalFolder(ED)).toBe("Ed");
  });

  test("URLs encode folders but keep the stem in the file name", () => {
    expect(encodeTrickcalSegment("Vivi (Divine)")).toBe("Vivi%20%28Divine%29");
    expect(trickcalAssetUrls("Vivi (Divine)", "ViviDivine")).toEqual({
      skel: "https://lootandwaifus.com/l2d/trickcal/Vivi%20%28Divine%29/ViviDivine.skel.asset",
      atlas: "https://lootandwaifus.com/l2d/trickcal/Vivi%20%28Divine%29/ViviDivine.atlas.asset",
    });
    expect(trickcalAssetUrls(trickcalFolder(SWIM), "KommySwimSkin1").skel).toBe(
      "https://lootandwaifus.com/l2d/trickcal/Swimsuit%20Kommy/KommySwimSkin1.skel.asset",
    );
  });

  test("persona paths round-trip the encoded folder and stem", async () => {
    const path = trickcalPath("Vivi (Divine)", "ViviDivine");
    expect(path).toBe("trickcal/Vivi%20%28Divine%29/ViviDivine");
    expect(parseTrickcalPath(path)).toEqual({ folder: "Vivi (Divine)", stem: "ViviDivine" });
    const resolved = await resolveTrickcalCostume(path, [DIVINE]);
    expect(resolved.urls).toEqual({
      skel: "https://lootandwaifus.com/l2d/trickcal/Vivi%20%28Divine%29/ViviDivine.skel.asset",
      atlas: "https://lootandwaifus.com/l2d/trickcal/Vivi%20%28Divine%29/ViviDivine.atlas.asset",
      pma: true,
    });
  });

  test("recovers the source casing after the server lowercases a wire path", async () => {
    const resolved = await resolveTrickcalCostume(
      "trickcal/vivi%20%28divine%29/vividivine",
      [DIVINE],
    );
    expect(resolved.path).toBe("trickcal/Vivi%20%28Divine%29/ViviDivine");
    expect(resolved.urls.skel).toContain("/Vivi%20%28Divine%29/ViviDivine.skel.asset");
  });

  test("malformed paths are rejected", () => {
    expect(parseTrickcalPath("trickcal/Vivi/ViviSkin1/extra")).toBeNull();
    expect(parseTrickcalPath("trickcal/..%2Fetc/passwd")).toBeNull();
    expect(parseTrickcalPath("trickcal/%E0%A4%A/Vivi")).toBeNull();
    expect(parseTrickcalPath("nikke/c010/c010_00")).toBeNull();
  });
});

describe("Trickcal probing", () => {
  test("stops at the first missing skin without downloading files", async () => {
    const calls: string[] = [];
    const fetcher = async (url: string): Promise<Response> => {
      calls.push(url);
      return { ok: !url.includes("ViviSkin3"), status: url.includes("ViviSkin3") ? 404 : 200 } as Response;
    };
    const skins = await probeTrickcalSkins(VIVI, fetcher);
    expect(skins.map((skin) => skin.stem)).toEqual(["Vivi", "ViviSkin1", "ViviSkin2"]);
    // Three hits plus the 404 that stops the scan.
    expect(calls).toHaveLength(4);
    expect(calls.every((url) => url.endsWith(".skel.asset"))).toBe(true);
  });

  test("known exceptions use their exact list without probing", async () => {
    let calls = 0;
    const fetcher = async (): Promise<Response> => {
      calls++;
      return { ok: true, status: 200 } as Response;
    };
    const skins = await probeTrickcalSkins(SWIM, fetcher);
    expect(skins).toHaveLength(4);
    expect(calls).toBe(0);
  });

  test("a missing base gives a needs-fixing message", async () => {
    const fetcher = async (): Promise<Response> => ({ ok: false, status: 404 } as Response);
    expect(await probeTrickcalSkins(VIVI, fetcher)).toEqual([]);
    const message = trickcalNeedsFixMessage(VIVI);
    expect(message).toContain(TRICKCAL_FIX_MESSAGE);
    expect(message).toContain("Vivi #10061");
  });
});

describe("Trickcal roster", () => {
  test("parses and filters the API response", () => {
    const roster = parseTrickcalCharacters([
      { id: 10061, name: "Vivi", rarity: "SSR", position: "Front", damage: "Magic" },
      { id: 10074, name: "Swimsuit Kommy", kr_name: "코미" },
      { id: "bad", name: "Nope" },
      { id: 10061, name: "Duplicate" },
    ]);
    expect(roster).toHaveLength(2);
    expect(roster[0]).toMatchObject({ id: "10061", name: "Vivi", rarity: "SSR" });
    expect(trickcalItems(roster, "swim")).toEqual([
      { character: roster[1], label: "Swimsuit Kommy", hint: "#10074" },
    ]);
    expect(findTrickcalByName(roster, "vivi")?.id).toBe("10061");
  });
});
