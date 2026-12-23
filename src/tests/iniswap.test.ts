import { describe, expect, test } from "bun:test";
import { fetchIniswapList } from "../core/iniswap";
import { state } from "../core/state";

describe("fetchIniswapList", () => {
  test("reads the list from iniswap.txt on the asset host", async () => {
    state.server.assetHost = "https://swap-a.test/base/";
    const urls: string[] = [];
    const names = await fetchIniswapList(async (url) => {
      urls.push(url);
      return new Response("# server swaps\n\nMaya\nEdgeworth\n");
    });
    expect(urls).toEqual(["https://swap-a.test/base/iniswap.txt"]);
    expect(names).toEqual(["Maya", "Edgeworth"]);
  });

  test("a missing iniswap.txt is an error, not an empty list", async () => {
    state.server.assetHost = "https://swap-b.test/base/";
    await expect(fetchIniswapList(async () => new Response("Not found", { status: 404 }))).rejects.toThrow("404");
  });

  test("network failures reach the caller", async () => {
    state.server.assetHost = "https://swap-c.test/base/";
    await expect(
      fetchIniswapList(async () => {
        throw new TypeError("offline");
      }),
    ).rejects.toThrow("offline");
  });
});
