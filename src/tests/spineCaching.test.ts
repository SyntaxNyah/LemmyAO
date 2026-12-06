import { describe, expect, test } from "bun:test";
import { cachedFetch, clearSpineCache, SPINE_CACHE } from "../spine/caching";

/** A Cache API stand-in: matches return clones, like the real implementation. */
class FakeCache {
  store = new Map<string, Response>();
  async match(url: string) {
    return this.store.get(url)?.clone();
  }
  async put(url: string, response: Response) {
    this.store.set(url, response);
  }
}

class FakeCacheStorage {
  caches = new Map<string, FakeCache>();
  async open(name: string) {
    let cache = this.caches.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.caches.set(name, cache);
    }
    return cache;
  }
  async delete(name: string) {
    return this.caches.delete(name);
  }
}

function fakeResponse(body: string, status = 200) {
  return new Response(status === 200 ? body : "", { status });
}

describe("cachedFetch", () => {
  test("fetches once, then serves the stored copy", async () => {
    const storage = new FakeCacheStorage();
    let calls = 0;
    const fetchStub = async () => {
      calls++;
      return fakeResponse("hello");
    };
    expect(await (await cachedFetch("https://x.test/a", { cacheStorage: storage, fetch: fetchStub })).text()).toBe("hello");
    expect(await (await cachedFetch("https://x.test/a", { cacheStorage: storage, fetch: fetchStub })).text()).toBe("hello");
    expect(calls).toBe(1);
  });

  test("stores each URL separately", async () => {
    const storage = new FakeCacheStorage();
    const fetchStub = async (url: string) => fakeResponse(url);
    await cachedFetch("https://x.test/a", { cacheStorage: storage, fetch: fetchStub });
    expect(await (await cachedFetch("https://x.test/b", { cacheStorage: storage, fetch: fetchStub })).text()).toBe(
      "https://x.test/b",
    );
  });

  test("a non-OK response is an error and is not cached", async () => {
    const storage = new FakeCacheStorage();
    let calls = 0;
    const fetchStub = async () => {
      calls++;
      return fakeResponse("missing", calls === 1 ? 404 : 200);
    };
    await expect(cachedFetch("https://x.test/gone", { cacheStorage: storage, fetch: fetchStub })).rejects.toThrow("404");
    expect(await (await cachedFetch("https://x.test/gone", { cacheStorage: storage, fetch: fetchStub })).text()).toBe("missing");
    expect(calls).toBe(2);
  });

  test("works without a Cache API (private modes), just without persistence", async () => {
    let calls = 0;
    const fetchStub = async () => {
      calls++;
      return fakeResponse("plain");
    };
    await cachedFetch("https://x.test/nostore", { cacheStorage: null, fetch: fetchStub });
    await cachedFetch("https://x.test/nostore", { cacheStorage: null, fetch: fetchStub });
    expect(calls).toBe(2);
  });
});

describe("clearSpineCache", () => {
  test("drops the stored responses so the next load fetches again", async () => {
    const storage = new FakeCacheStorage();
    let calls = 0;
    const fetchStub = async () => {
      calls++;
      return fakeResponse("fresh");
    };
    await cachedFetch("https://x.test/a", { cacheStorage: storage, fetch: fetchStub });
    expect(storage.caches.has(SPINE_CACHE)).toBe(true);
    await clearSpineCache(storage);
    expect(storage.caches.has(SPINE_CACHE)).toBe(false);
    await cachedFetch("https://x.test/a", { cacheStorage: storage, fetch: fetchStub });
    expect(calls).toBe(2);
  });

  test("clearing without a Cache API is a no-op", async () => {
    await clearSpineCache(null);
  });
});
