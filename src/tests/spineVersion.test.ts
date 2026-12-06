import { describe, expect, test } from "bun:test";
import { spineRuntimeVersion, spineVersionFromBinary } from "../spine/spine-files";

/** The first bytes of a real Nikke `.skel` (spine 4.0.47). */
const HEADER_40 = new Uint8Array([
  0x41, 0x53, 0x36, 0xf7, 0xcf, 0x36, 0x68, 0x7c, 0x07, 0x34, 0x2e, 0x30, 0x2e, 0x34, 0x37,
]);
/** The first bytes of a real Nikke `.skel` (spine 4.1.20). */
const HEADER_41 = new Uint8Array([
  0xdb, 0xbc, 0x0d, 0xeb, 0x41, 0x18, 0xbd, 0x34, 0x07, 0x34, 0x2e, 0x31, 0x2e, 0x32, 0x30,
]);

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

  test("returns an empty string for truncated or empty data", () => {
    expect(spineVersionFromBinary(new Uint8Array())).toBe("");
    expect(spineVersionFromBinary(new Uint8Array(8))).toBe("");
    expect(spineVersionFromBinary(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 0x7f]))).toBe("");
  });
});

