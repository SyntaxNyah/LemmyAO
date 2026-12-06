import { describe, expect, test } from "bun:test";
import {
  decodePersona,
  encodePersona,
  enzaIdFromPath,
  loadPersona,
  savePersona,
  type SpinePersona,
} from "../spine/persona";
import { isOverlayAnimation } from "../spine/animations";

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

describe("isOverlayAnimation", () => {
  test("face, lip and eye clips are overlays; bodies are not", () => {
    expect(isOverlayAnimation("face_smile")).toBe(true);
    expect(isOverlayAnimation("lip_wait")).toBe(true);
    expect(isOverlayAnimation("Eye_Left")).toBe(true);
    expect(isOverlayAnimation("wait")).toBe(false);
    expect(isOverlayAnimation("smile1")).toBe(false);
    expect(isOverlayAnimation("")).toBe(false);
  });
});

describe("encodePersona / decodePersona", () => {
  test("a body and its overlays round-trip through the emote field", () => {
    const encoded = encodePersona(PERSONA);
    expect(encoded).toBe("sc:1040260010:smile1+lip_wait+face_smile");
    expect(decodePersona(encoded)).toEqual({
      enzaId: "1040260010",
      body: "smile1",
      overlays: ["lip_wait", "face_smile"],
    });
  });

  test("only face/lip/eye clips survive as overlays; junk is dropped", () => {
    const encoded = encodePersona({ ...PERSONA, overlays: ["smile2", "lip_anger", "not valid!"] });
    expect(encoded).toBe("sc:1040260010:smile1+lip_anger");
    expect(decodePersona("sc:1040260010:wait+smile2+eye_left")?.overlays).toEqual(["eye_left"]);
  });

  test("a missing body defaults to wait", () => {
    expect(encodePersona({ ...PERSONA, body: "" })).toBe("sc:1040260010:wait+lip_wait+face_smile");
    expect(decodePersona("sc:1040260010:")?.body).toBe("wait");
  });

  test("anything that isn't a persona decodes to null", () => {
    expect(decodePersona("normal")).toBeNull();
    expect(decodePersona("sc:")).toBeNull();
    expect(decodePersona("sc:luca:wait")).toBeNull();
    expect(decodePersona("sc:123:wait")).toBeNull();
    expect(decodePersona(null)).toBeNull();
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
