import { describe, expect, test } from "bun:test";
import {
  clampZoom,
  decodePersona,
  encodePersona,
  enzaIdFromPath,
  loadPersona,
  onePerCategory,
  overlayCategory,
  savePersona,
  type SpinePersona,
} from "../spine/persona";

const PERSONA: SpinePersona = {
  enzaId: "1040260010",
  path: "spine/idols/stand/1040260010/",
  label: "【broken shout】斑鳩ルカ",
  body: "smile1",
  overlays: ["lip_wait", "face_smile"],
};

class FakeStorage {
  data = new Map<string, string>();
  getItem = (key: string): string | null => this.data.get(key) ?? null;
  setItem = (key: string, value: string): void => void this.data.set(key, value);
  removeItem = (key: string): void => void this.data.delete(key);
}

describe("overlay categories", () => {
  test("face, eye and lip clips are overlays; bodies are not", () => {
    expect(overlayCategory("face_smile")).toBe("face");
    expect(overlayCategory("Eye_Left")).toBe("eye");
    expect(overlayCategory("lip_wait")).toBe("lip");
    expect(overlayCategory("wait")).toBeNull();
    expect(overlayCategory("")).toBeNull();
  });

  test("onePerCategory keeps the first of each category", () => {
    expect(onePerCategory(["lip_smile", "lip_wait", "eye_left", "smile1", "face_sad"])).toEqual([
      "lip_smile",
      "eye_left",
      "face_sad",
    ]);
  });
});

describe("encodePersona / decodePersona", () => {
  test("the exact costume path and animation round-trip through the emote field", () => {
    const encoded = encodePersona(PERSONA);
    expect(encoded).toBe("sc:spine/idols/stand/1040260010/:smile1+lip_wait+face_smile");
    expect(decodePersona(encoded)).toEqual({
      enzaId: "1040260010",
      path: "spine/idols/stand/1040260010/",
      body: "smile1",
      overlays: ["lip_wait", "face_smile"],
      zoom: 100,
    });
  });

  test("a custom zoom rides as a trailing *percent suffix", () => {
    expect(encodePersona({ ...PERSONA, zoom: 150 })).toBe(
      "sc:spine/idols/stand/1040260010/:smile1+lip_wait+face_smile*150",
    );
    expect(decodePersona("sc:spine/idols/stand/1040260010/:talk+lip_wait*150")).toEqual({
      enzaId: "1040260010",
      path: "spine/idols/stand/1040260010/",
      body: "talk",
      overlays: ["lip_wait"],
      zoom: 150,
    });
  });

  test("zoom is clamped to 50-999 and 100 is left off the wire", () => {
    expect(encodePersona({ ...PERSONA, zoom: 25 })).toContain("*50");
    expect(encodePersona({ ...PERSONA, zoom: 5000 })).toContain("*999");
    expect(encodePersona({ ...PERSONA, zoom: 100 })).toBe(
      "sc:spine/idols/stand/1040260010/:smile1+lip_wait+face_smile",
    );
    expect(decodePersona("sc:spine/idols/stand/1040260010/:wait*5")?.zoom).toBe(50);
    expect(clampZoom(Number.NaN)).toBe(100);
    expect(clampZoom(undefined)).toBe(100);
    expect(clampZoom("140")).toBe(140);
  });

  test("the top of the range round-trips through the wire", () => {
    expect(encodePersona({ ...PERSONA, zoom: 999 })).toBe(
      "sc:spine/idols/stand/1040260010/:smile1+lip_wait+face_smile*999",
    );
    expect(decodePersona("sc:spine/idols/stand/1040260010/:talk+lip_wait*999")).toEqual({
      enzaId: "1040260010",
      path: "spine/idols/stand/1040260010/",
      body: "talk",
      overlays: ["lip_wait"],
      zoom: 999,
    });
  });

  test("the costume type is preserved (stand_costume vs stand)", () => {
    const costume = { ...PERSONA, path: "spine/idols/stand_costume/1040260010/" };
    expect(encodePersona(costume)).toContain("sc:spine/idols/stand_costume/1040260010/:");
    expect(decodePersona(encodePersona(costume))?.path).toBe("spine/idols/stand_costume/1040260010/");
  });

  test("only face/eye/lip clips survive as overlays, one per category", () => {
    const encoded = encodePersona({ ...PERSONA, overlays: ["smile2", "lip_anger", "lip_wait", "not valid!"] });
    expect(encoded).toBe("sc:spine/idols/stand/1040260010/:smile1+lip_anger");
    expect(decodePersona("sc:spine/idols/stand/1040260010/:wait+smile2+eye_left+eye_right")?.overlays).toEqual([
      "eye_left",
    ]);
  });

  test("a missing body defaults to wait", () => {
    expect(encodePersona({ ...PERSONA, body: "" })).toBe("sc:spine/idols/stand/1040260010/:wait+lip_wait+face_smile");
    expect(decodePersona("sc:spine/idols/stand/1040260010/:")?.body).toBe("wait");
  });

  test("anything that isn't a persona decodes to null", () => {
    expect(decodePersona("normal")).toBeNull();
    expect(decodePersona("sc:")).toBeNull();
    expect(decodePersona("sc:luca:wait")).toBeNull();
    expect(decodePersona("sc:spine/idols/stand/:wait")).toBeNull();
    expect(decodePersona("sc:../etc/:wait")).toBeNull();
    expect(decodePersona(null)).toBeNull();
  });
});

describe("Nikke personas", () => {
  test("round-trips a Nikke costume through the wire", () => {
    const persona: SpinePersona = {
      enzaId: "c010_00",
      path: "nikke/c010/c010_00",
      label: "Rapi",
      body: "idle",
      overlays: [],
      zoom: 150,
    };
    const encoded = encodePersona(persona);
    expect(encoded).toBe("sc:nikke/c010/c010_00:idle*150");
    expect(decodePersona(encoded)).toEqual({
      enzaId: "c010_00",
      path: "nikke/c010/c010_00",
      body: "idle",
      overlays: [],
      zoom: 150,
    });
  });

  test("accepts aim/cover paths and rejects malformed Nikke paths", () => {
    expect(decodePersona("sc:nikke/c010/aim/c010_aim_00:idle")?.enzaId).toBe("c010_aim_00");
    expect(decodePersona("sc:nikke/c010/cover/c010_cover_00:idle")?.path).toBe("nikke/c010/cover/c010_cover_00");
    expect(decodePersona("sc:nikke/c010/:idle")).toBeNull();
    expect(decodePersona("sc:nikke/bad id/c010_00:idle")).toBeNull();
    expect(decodePersona("sc:nikke/c010/sideways/c010_x:idle")).toBeNull();
  });
});

describe("Trickcal personas", () => {
  test("round-trips an encoded folder and stem through the wire", () => {
    const persona: SpinePersona = {
      enzaId: "Vivi (Divine)/ViviDivine",
      path: "trickcal/Vivi%20%28Divine%29/ViviDivine",
      label: "Vivi (Divine) - Skin 1",
      body: "Idle_1",
      overlays: [],
      zoom: 100,
    };
    const encoded = encodePersona(persona);
    expect(encoded).toBe("sc:trickcal/Vivi%20%28Divine%29/ViviDivine:Idle_1");
    expect(decodePersona(encoded)).toEqual({
      enzaId: "Vivi%20%28Divine%29/ViviDivine",
      path: "trickcal/Vivi%20%28Divine%29/ViviDivine",
      body: "Idle_1",
      overlays: [],
      zoom: 100,
    });
  });

  test("rejects malformed Trickcal paths", () => {
    expect(decodePersona("sc:trickcal/Vivi/Vivi/extra:wait")).toBeNull();
    expect(decodePersona("sc:trickcal/Vivi:wait")).toBeNull();
    expect(decodePersona("sc:trickcal/%E0%A4%A/Vivi:wait")).toBeNull();
  });
});

describe("enzaIdFromPath", () => {
  test("takes the trailing costume ID", () => {
    expect(enzaIdFromPath("spine/idols/stand/1040260010/")).toBe("1040260010");
    expect(enzaIdFromPath("spine/idols/stand/1040260010")).toBe("1040260010");
  });

  test("rejects paths without one", () => {
    expect(enzaIdFromPath("spine/idols/stand/")).toBeNull();
    expect(enzaIdFromPath("")).toBeNull();
  });
});

describe("persona storage", () => {
  test("saves per character and clears with null", () => {
    const storage = new FakeStorage();
    savePersona("Luca", PERSONA, storage);
    expect(loadPersona("luca", storage)).toEqual(PERSONA);
    expect(loadPersona("Phoenix", storage)).toBeNull();
    savePersona("Luca", null, storage);
    expect(loadPersona("Luca", storage)).toBeNull();
  });

  test("persists a custom zoom but not the default", () => {
    const storage = new FakeStorage();
    savePersona("Luca", { ...PERSONA, zoom: 160 }, storage);
    expect(loadPersona("luca", storage)).toEqual({ ...PERSONA, zoom: 160 });
    savePersona("Luca", { ...PERSONA, zoom: 100 }, storage);
    expect(loadPersona("luca", storage)).toEqual(PERSONA);
    savePersona("Luca", { ...PERSONA, zoom: 9999 }, storage);
    expect(loadPersona("luca", storage)?.zoom).toBe(999);
  });

  test("drops malformed entries and junk json", () => {
    const storage = new FakeStorage();
    storage.setItem("live2dPersonas", "not json");
    expect(loadPersona("Luca", storage)).toBeNull();
    storage.setItem(
      "live2dPersonas",
      JSON.stringify({ luca: { enzaId: "1040260010" }, ok: PERSONA }),
    );
    expect(loadPersona("Luca", storage)).toBeNull();
    expect(loadPersona("ok", storage)).toEqual(PERSONA);
  });

  test("without storage it is a silent no-op", () => {
    expect(loadPersona("Luca", null)).toBeNull();
    savePersona("Luca", PERSONA, null);
  });
});

