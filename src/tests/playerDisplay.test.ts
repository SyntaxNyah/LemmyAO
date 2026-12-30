import { describe, expect, test } from "bun:test";
import { displayIpid } from "../ui/client/playerDisplay";

describe("displayIpid", () => {
  test("a long fingerprint is cut to a short prefix", () => {
    const ipid = "0123456789abcdef".repeat(4);
    expect(displayIpid(ipid)).toBe("0123456789…");
  });

  test("short values pass through and a missing IPID is a dash", () => {
    expect(displayIpid("abc")).toBe("abc");
    expect(displayIpid("0123456789ab")).toBe("0123456789ab");
    expect(displayIpid("")).toBe("—");
  });
});
