import { describe, expect, test } from "bun:test";
import { parseIniswapList } from "../utils/parseIniswapList";

describe("parseIniswapList", () => {
  test("returns one folder name per line", () => {
    expect(parseIniswapList("iniswap1\niniswap2\niniswap3")).toEqual(["iniswap1", "iniswap2", "iniswap3"]);
  });

  test("handles CRLF line endings", () => {
    expect(parseIniswapList("a\r\nb\r\n")).toEqual(["a", "b"]);
  });

  test("skips blank lines and trims whitespace", () => {
    expect(parseIniswapList("  a  \n\n   \nb")).toEqual(["a", "b"]);
  });

  test("skips # comment lines, even indented", () => {
    expect(parseIniswapList("# my swaps\na\n#b\n  # also a comment\nc")).toEqual(["a", "c"]);
  });

  test("returns an empty array for an empty file", () => {
    expect(parseIniswapList("")).toEqual([]);
  });
});
