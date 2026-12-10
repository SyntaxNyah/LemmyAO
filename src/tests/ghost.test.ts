import { describe, expect, test } from "bun:test";
import { resolveGhostCostume } from "../spine/ghost";
import { savePersona, type SpinePersona } from "../spine/persona";
import { nikkeUrls } from "../spine/nikke";
import { spineDataUrls } from "../spine/shinycolors";

const HOST = "https://host.example/";

class FakeStorage {
  data = new Map<string, string>();
  getItem = (key: string): string | null => this.data.get(key) ?? null;
  setItem = (key: string, value: string): void => void this.data.set(key, value);
  removeItem = (key: string): void => void this.data.delete(key);
}

const NIKKE_PERSONA: SpinePersona = {
  enzaId: "c010_00",
  path: "nikke/c010/c010_00",
  label: "Rapi",
  body: "idle",
  overlays: ["lip_wait", "lip_smile", "face_smile"],
  zoom: 150,
};

describe("resolveGhostCostume", () => {
  test("a Nikke persona ghosts its exact costume, mix and zoom", async () => {
    const storage = new FakeStorage();
    savePersona("Luka", NIKKE_PERSONA, storage);
    const ghost = await resolveGhostCostume({ name: "Luka", model: "" }, HOST, { storage });
    expect(ghost).toEqual({
      urls: nikkeUrls(NIKKE_PERSONA.path),
      body: "idle",
      // One overlay per category survives (the first lip_ wins).
      overlays: ["lip_wait", "face_smile"],
      zoom: 150,
    });
  });

  test("a ShinyColors persona ghosts the proxy costume path", async () => {
    const storage = new FakeStorage();
    const persona: SpinePersona = {
      enzaId: "1040260010",
      path: "spine/idols/stand/1040260010/",
      label: "Luka",
      body: "wait",
      overlays: [],
    };
    savePersona("luka", persona, storage);
    const ghost = await resolveGhostCostume({ name: "Luka" }, HOST, { storage });
    const urls = spineDataUrls(persona.path);
    expect(ghost).toEqual({
      urls: { json: urls.json, atlas: urls.atlas },
      body: "wait",
      overlays: [],
      zoom: 100,
    });
  });

  test("a persona's zoom is clamped to the wire range", async () => {
    const storage = new FakeStorage();
    storage.setItem(
      "live2dPersonas",
      JSON.stringify({
        luka: { enzaId: "c010_00", path: "nikke/c010/c010_00", label: "", body: "idle", overlays: [], zoom: 5000 },
      }),
    );
    const ghost = await resolveGhostCostume({ name: "Luka" }, HOST, { storage });
    expect(ghost?.zoom).toBe(999);
  });

  test("a char.ini spine model ghosts its local files", async () => {
    const ghost = await resolveGhostCostume({ name: "SpineTest", model: "data.json" }, HOST, { storage: null });
    expect(ghost).toEqual({
      urls: {
        json: `${HOST}characters/spinetest/data.json`,
        atlas: `${HOST}characters/spinetest/data.atlas`,
      },
      body: null,
      overlays: [],
      zoom: 100,
    });
  });

  test("a shinycolors model resolves its default dress for the ghost", async () => {
    const shinyCostume = async (spec: string) => ({
      urls: { json: `https://proxy/${spec}/data.json`, atlas: `https://proxy/${spec}/data.atlas` },
    });
    const ghost = await resolveGhostCostume(
      { name: "Luka", model: "shinycolors:1040260010" },
      HOST,
      { storage: null, shinyCostume },
    );
    expect(ghost).toEqual({
      urls: {
        json: "https://proxy/shinycolors:1040260010/data.json",
        atlas: "https://proxy/shinycolors:1040260010/data.atlas",
      },
      body: null,
      overlays: [],
      zoom: 100,
    });
  });

  test("a failed dress lookup yields no ghost", async () => {
    const shinyCostume = async () => {
      throw new Error("offline");
    };
    expect(
      await resolveGhostCostume({ name: "Luka", model: "shinycolors:1040260010" }, HOST, {
        storage: null,
        shinyCostume,
      }),
    ).toBeNull();
  });

  test("ordinary sprite characters have no spine ghost", async () => {
    expect(await resolveGhostCostume({ name: "Phoenix", model: "" }, HOST, { storage: null })).toBeNull();
    expect(await resolveGhostCostume(null, HOST, { storage: null })).toBeNull();
    expect(await resolveGhostCostume({ name: "" }, HOST, { storage: null })).toBeNull();
  });

  test("an Arknights persona ghosts its model URLs as PMA", async () => {
    const storage = new FakeStorage();
    savePersona(
      "Luka",
      {
        enzaId: "002_amiya",
        path: "arknights/002_amiya",
        label: "Amiya",
        body: "Default",
        overlays: [],
        zoom: 100,
      },
      storage,
    );
    const arkCostume = async (path: string) => ({
      urls: { skel: `https://ark/${path}.skel`, atlas: `https://ark/${path}.atlas` },
    });
    const ghost = await resolveGhostCostume({ name: "Luka", model: "" }, HOST, { storage, arkCostume });
    expect(ghost).toEqual({
      urls: {
        skel: "https://ark/arknights/002_amiya.skel",
        atlas: "https://ark/arknights/002_amiya.atlas",
        pma: true,
      },
      body: "Default",
      overlays: [],
      zoom: 100,
    });
  });

  test("a Trickcal persona ghosts its encoded binary model URLs", async () => {
    const storage = new FakeStorage();
    const persona: SpinePersona = {
      enzaId: "176/ViviDivine",
      path: "trickcal/Vivi%20%28Divine%29/ViviDivine",
      label: "Vivi (Divine)",
      body: "Idle_1",
      overlays: [],
      zoom: 120,
    };
    savePersona("Luka", persona, storage);
    const trickcalCostume = async () => ({
      urls: { skel: "https://tc/model.skel", atlas: "https://tc/model.atlas", pma: true },
    });
    const ghost = await resolveGhostCostume({ name: "Luka", model: "" }, HOST, {
      storage,
      trickcalCostume,
    });
    expect(ghost).toEqual({
      urls: { skel: "https://tc/model.skel", atlas: "https://tc/model.atlas", pma: true },
      body: "Idle_1",
      overlays: [],
      zoom: 120,
    });
  });

  test("a Counter:Side persona ghosts its JSON model URLs", async () => {
    const storage = new FakeStorage();
    savePersona(
      "Luka",
      {
        enzaId: "ab_unit_game/M_TANK",
        path: "counter/ab_unit_game/M_TANK",
        label: "Heavy Tank",
        body: "ASTAND",
        overlays: [],
        zoom: 100,
      },
      storage,
    );
    const counterCostume = async (path: string) => ({
      urls: { json: `https://cs/${path}.json`, atlas: `https://cs/${path}.atlas` },
    });
    const ghost = await resolveGhostCostume({ name: "Luka", model: "" }, HOST, { storage, counterCostume });
    expect(ghost).toEqual({
      urls: {
        json: "https://cs/counter/ab_unit_game/M_TANK.json",
        atlas: "https://cs/counter/ab_unit_game/M_TANK.atlas",
      },
      body: "ASTAND",
      overlays: [],
      zoom: 100,
    });
  });
});
