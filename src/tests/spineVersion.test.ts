import { describe, expect, test } from "bun:test";
import { spineRuntimeVersion } from "../spine/spine-files";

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

  test("4.0 and 4.1 use the 4.1 runtime", () => {
    expect(spineRuntimeVersion("4.0.31")).toBe("4.1");
    expect(spineRuntimeVersion("4.1.17")).toBe("4.1");
  });

  test("newer or missing versions are rejected", () => {
    expect(spineRuntimeVersion("4.2.33")).toBeNull();
    expect(spineRuntimeVersion("")).toBeNull();
    expect(spineRuntimeVersion(null)).toBeNull();
  });
});
