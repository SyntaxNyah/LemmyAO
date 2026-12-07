import { describe, expect, test } from "bun:test";
import {
  CS_BASE,
  counterPath,
  counterTargetFromPath,
  counterUrls,
  csCategories,
  csGroupOf,
  csItems,
  csModelFor,
  parseCsManifest,
} from "../spine/counterside";
import { decodePersona, encodePersona } from "../spine/persona";

interface Fixture {
  category: string;
  bundle: string;
  variant: string;
  name: string;
  displayName: string;
}

const FIXTURES: Fixture[] = [
  { category: "combat", bundle: "ab_unit_game", variant: "M_TANK", name: "M_TANK", displayName: "Heavy Tank" },
  { category: "sd", bundle: "ab_unit_sd", variant: "UNIT_SD_REAPER", name: "UNIT_SD_REAPER", displayName: "Reaper" },
  { category: "illustration", bundle: "ab_unit_illust", variant: "UNIT_YOO", name: "UNIT_YOO", displayName: "Yoo Mina" },
  { category: "skill_trophy", bundle: "ab_trophy", variant: "TROPHY_SKILL", name: "TROPHY_SKILL", displayName: "Skill Emblem" },
  { category: "fx", bundle: "ab_fx", variant: "FX_NOISE", name: "FX_NOISE", displayName: "White Noise" },
];

function entry(fixture: Fixture) {
  const dir = `/spine/${fixture.category}/${fixture.bundle}/${fixture.variant}/`;
  return {
    id: `${fixture.category}/${fixture.bundle}/${fixture.variant}`,
    category: fixture.category,
    categories: [fixture.category],
    name: fixture.name,
    displayName: fixture.displayName,
    bundle: fixture.bundle,
    variant: fixture.variant,
    jsonUrl: `${dir}${fixture.variant}.json`,
    atlasUrl: `${dir}${fixture.variant}.atlas`,
    textureUrl: `${dir}${fixture.variant}.png`,
  };
}

const RAW = {
  version: 13,
  spineVersion: "3.7.93",
  count: FIXTURES.length,
  categories: [
    { id: "combat", label: "combat", count: 1 },
    { id: "sd", label: "sd", count: 1 },
    { id: "illustration", label: "illustration", count: 1 },
    { id: "skill_trophy", label: "skill_trophy", count: 1 },
    { id: "fx", label: "fx", count: 1 },
  ],
  models: [
    ...FIXTURES.map(entry),
    // Invalid: bundle with a space, relative URLs, missing category.
    { ...entry(FIXTURES[0]), bundle: "bad bundle" },
    { ...entry(FIXTURES[0]), jsonUrl: "spine/x.json" },
    { ...entry(FIXTURES[0]), category: "" },
  ],
};

const manifest = parseCsManifest(RAW);

describe("Counter:Side manifest", () => {
  test("keeps renderable entries and drops invalid bundles/URLs/categories", () => {
    expect(manifest.spineVersion).toBe("3.7.93");
    expect(manifest.models).toHaveLength(FIXTURES.length);
    expect(manifest.models.map((model) => model.variant)).toEqual(FIXTURES.map((f) => f.variant));
  });

  test("groups the archive's categories", () => {
    expect(csGroupOf("combat")).toBe("employees");
    expect(csGroupOf("sd")).toBe("employees");
    expect(csGroupOf("illustration")).toBe("illustrations");
    expect(csGroupOf("decorative_trophy")).toBe("trophies");
    expect(csGroupOf("ui_event")).toBe("fx");
    const employees = csCategories(manifest, "employees");
    expect(employees.map((entry) => [entry.id, entry.label, entry.count])).toEqual([
      ["combat", "Combat", 1],
      ["sd", "SD", 1],
      ["other_combat", "Other combat", 0],
      ["other_sd", "Other SD", 0],
    ]);
  });
});

describe("Counter:Side picker", () => {
  test("filters by group, category and query", () => {
    expect(csItems(manifest, "employees").map((item) => item.model.variant)).toEqual([
      "M_TANK",
      "UNIT_SD_REAPER",
    ]);
    expect(csItems(manifest, "employees", "combat").map((item) => item.model.variant)).toEqual(["M_TANK"]);
    expect(csItems(manifest, "illustrations").map((item) => item.model.variant)).toEqual(["UNIT_YOO"]);
    expect(csItems(manifest, "trophies").map((item) => item.model.variant)).toEqual(["TROPHY_SKILL"]);
    expect(csItems(manifest, "fx").map((item) => item.model.variant)).toEqual(["FX_NOISE"]);
    expect(csItems(manifest, "employees", "", "heavy").map((item) => item.model.variant)).toEqual(["M_TANK"]);
    expect(csItems(manifest, "employees", "", "ab_unit_sd").map((item) => item.model.variant)).toEqual([
      "UNIT_SD_REAPER",
    ]);
    expect(csItems(manifest, "fx", "", "noise").map((item) => item.model.variant)).toEqual(["FX_NOISE"]);
  });
});

describe("Counter:Side URLs and personas", () => {
  test("the persona path round-trips with bundle/variant as its identity", () => {
    const path = counterPath("ab_unit_game", "M_TANK");
    expect(path).toBe("counter/ab_unit_game/M_TANK");
    expect(counterTargetFromPath(path)).toEqual({ bundle: "ab_unit_game", variant: "M_TANK" });
    expect(counterTargetFromPath("counter/ab_unit_game")).toBeNull();
    expect(counterTargetFromPath("spine/idols/stand/1040260010/")).toBeNull();
    const wire = encodePersona({ path, body: "ASTAND", overlays: [] });
    expect(wire).toBe("sc:counter/ab_unit_game/M_TANK:ASTAND");
    expect(decodePersona(wire)).toEqual({
      enzaId: "ab_unit_game/M_TANK",
      path,
      body: "ASTAND",
      overlays: [],
      zoom: 100,
    });
  });

  test("model URLs prefix the raw GitHub base", () => {
    expect(counterUrls(manifest.models[0])).toEqual({
      json: `${CS_BASE}/spine/combat/ab_unit_game/M_TANK/M_TANK.json`,
      atlas: `${CS_BASE}/spine/combat/ab_unit_game/M_TANK/M_TANK.atlas`,
    });
  });

  test("model lookup ignores case (AO lowercases the emote field)", () => {
    expect(csModelFor(manifest, "AB_UNIT_GAME", "m_tank")?.variant).toBe("M_TANK");
    expect(csModelFor(manifest, "ab_unit_game", "M_TANK")?.variant).toBe("M_TANK");
    expect(csModelFor(manifest, "missing", "M_TANK")).toBeUndefined();
  });
});
