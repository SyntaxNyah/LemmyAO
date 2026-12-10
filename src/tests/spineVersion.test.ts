import { describe, expect, test } from "bun:test";
import {
  defaultSkinName,
  retagSpineJson,
  sanitizeSpineJson,
  spinePageUrl,
  spineRuntimeVersion,
  spineVersionFromBinary,
} from "../spine/spine-files";

/** The first bytes of a real Nikke `.skel` (spine 4.0.47). */
const HEADER_40 = new Uint8Array([
  0x41, 0x53, 0x36, 0xf7, 0xcf, 0x36, 0x68, 0x7c, 0x07, 0x34, 0x2e, 0x30, 0x2e, 0x34, 0x37,
]);
/** The first bytes of a real Nikke `.skel` (spine 4.1.20). */
const HEADER_41 = new Uint8Array([
  0xdb, 0xbc, 0x0d, 0xeb, 0x41, 0x18, 0xbd, 0x34, 0x07, 0x34, 0x2e, 0x31, 0x2e, 0x32, 0x30,
]);

const text = (value: string) => [...new TextEncoder().encode(value)];
/** The first bytes of a real Arknights `.skel` (spine 3.8.99): a hash string, then the version. */
const HEADER_38 = new Uint8Array([0x1c, ...text("xCoNvV33zGf72m9Bb0QCZb8+yS4"), 0x07, ...text("3.8.99")]);
/** A 3.8 binary exported without a hash: a null string, then the version. */
const HEADER_38_NO_HASH = new Uint8Array([0x00, 0x07, ...text("3.8.99")]);

describe("spineRuntimeVersion", () => {
  test("3.6 and older 3.x skeletons parse with the 3.7 runtime", () => {
    expect(spineRuntimeVersion("3.6.53")).toBe("3.7");
    expect(spineRuntimeVersion("3.7.94")).toBe("3.7");
    expect(spineRuntimeVersion("3.5.51")).toBe("3.7");
    expect(spineRuntimeVersion("3.4.02")).toBe("3.7");
  });

  test("3.8 gets its own runtime", () => {
    expect(spineRuntimeVersion("3.8.99")).toBe("3.8");
  });

  test("4.0 and 4.1 each get their own runtime", () => {
    expect(spineRuntimeVersion("4.0.31")).toBe("4.0");
    expect(spineRuntimeVersion("4.0.47")).toBe("4.0");
    expect(spineRuntimeVersion("4.1.17")).toBe("4.1");
    expect(spineRuntimeVersion("4.1.20")).toBe("4.1");
  });

  test("newer or missing versions are rejected", () => {
    expect(spineRuntimeVersion("4.2.33")).toBeNull();
    expect(spineRuntimeVersion("")).toBeNull();
    expect(spineRuntimeVersion(null)).toBeNull();
  });
});

describe("spineVersionFromBinary", () => {
  test("reads the version that follows the two binary hashes", () => {
    expect(spineVersionFromBinary(HEADER_40)).toBe("4.0.47");
    expect(spineVersionFromBinary(HEADER_41)).toBe("4.1.20");
  });

  test("reads a 3.8 version that follows the hash string", () => {
    expect(spineVersionFromBinary(HEADER_38)).toBe("3.8.99");
  });

  test("reads a 3.8 version when the hash string is empty", () => {
    expect(spineVersionFromBinary(HEADER_38_NO_HASH)).toBe("3.8.99");
  });

  test("returns an empty string for truncated or empty data", () => {
    expect(spineVersionFromBinary(new Uint8Array())).toBe("");
    expect(spineVersionFromBinary(new Uint8Array(8))).toBe("");
    expect(spineVersionFromBinary(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 0x7f]))).toBe("");
  });
});

describe("sanitizeSpineJson", () => {
  test("defaults missing zero-frame times on drawOrder and events", () => {
    const json = {
      skeleton: { spine: "3.7.93" },
      animations: {
        A: {
          drawOrder: [{ offsets: [] as unknown[] }, { time: 2, offsets: [] as unknown[] }],
          events: [{ name: "x" }],
          bones: { b: { rotate: [{ angle: 1 }] } },
        },
      },
    };
    sanitizeSpineJson(json);
    const frames = json.animations.A.drawOrder as { time?: number }[];
    expect(frames[0].time).toBe(0);
    expect(frames[1].time).toBe(2);
    const events = json.animations.A.events as { name: string; time?: number }[];
    expect(events[0].time).toBe(0);
    // Bone timelines are a different format; they are left untouched.
    expect("time" in json.animations.A.bones.b.rotate[0]).toBe(false);
  });

  test("leaves invalid shapes alone", () => {
    expect(sanitizeSpineJson(null)).toBeNull();
    expect(sanitizeSpineJson({})).toEqual({});
    expect(sanitizeSpineJson({ animations: { A: null } })).toEqual({ animations: { A: null } });
  });
});

describe("retagSpineJson", () => {
  test("copies the skeleton header, leaving the original alone", () => {
    const json = { skeleton: { spine: "3.7.93", width: 100 }, animations: {} };
    const retagged = retagSpineJson(json, "3.8") as {
      skeleton: { spine: string; width: number };
      animations: object;
    };
    expect(retagged.skeleton).toEqual({ spine: "3.8.99", width: 100 });
    expect(json.skeleton.spine).toBe("3.7.93");
    expect(retagged.animations).toBe(json.animations);
  });
});

describe("spinePageUrl", () => {
  test("percent-encodes `#` in atlas page names (Arknights skins/illustrations)", () => {
    const atlas =
      "https://x/models_illust/dyn_illust_003_kalts_boc%236/dyn_illust_char_003_kalts_boc%236.atlas";
    expect(spinePageUrl("dyn_illust_char_003_kalts_boc#6.png", atlas, "https://base/")).toBe(
      "https://x/models_illust/dyn_illust_003_kalts_boc%236/dyn_illust_char_003_kalts_boc%236.png",
    );
  });

  test("plain and nested page names resolve against the atlas directory", () => {
    const atlas = "https://x/a/data.atlas";
    expect(spinePageUrl("data.png", atlas, "https://base/")).toBe("https://x/a/data.png");
    expect(spinePageUrl("pages/a.png", atlas, "https://base/")).toBe("https://x/a/pages/a.png");
  });
});
describe("defaultSkinName", () => {
  test("prefers Normal in both modes", () => {
    expect(defaultSkinName(["default", "Normal", "Off"])).toBe("Normal");
    expect(defaultSkinName(["default", "Normal", "Off"], "non-default")).toBe("Normal");
  });

  test("normal mode keeps default ahead of other skins", () => {
    expect(defaultSkinName(["default", "Skin1"])).toBe("default");
  });

  test("non-default mode skips the placeholder skin", () => {
    expect(defaultSkinName(["default", "Skin1"], "non-default")).toBe("Skin1");
    expect(defaultSkinName(["default"], "non-default")).toBe("default");
    expect(defaultSkinName([])).toBeNull();
  });
});
