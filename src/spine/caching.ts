/**
 * Cache-first storage for the ShinyColors spine viewer.
 *
 * The costume files live on a host that should not be hammered, so every
 * response is kept in the Cache API and served from there on later visits.
 * There is no expiry: the Settings page offers an explicit "Clear cache"
 * button for when new costumes ship. When the Cache API is unavailable
 * (insecure context, private-mode edge cases) this degrades to plain fetch.
 */

export const SPINE_CACHE = "lemmyao-spine-v1";

/** The subset of the Cache API we use (structural, so tests can fake it). */
export interface SpineCacheLike {
  match(url: string): Promise<Response | undefined>;
  put(url: string, response: Response): Promise<void>;
}

export interface SpineCacheStorage {
  open(name: string): Promise<SpineCacheLike>;
  delete(name: string): Promise<boolean>;
}

export interface SpineFetchOptions {
  /** Cache storage to use; defaults to the page's; null disables caching. */
  cacheStorage?: SpineCacheStorage | null;
  /** Fetcher to use; defaults to the global fetch (tests inject a stub). */
  fetch?: (url: string) => Promise<Response>;
}

async function openCache(storage: SpineCacheStorage | null): Promise<SpineCacheLike | null> {
  if (!storage) return null;
  try {
    return await storage.open(SPINE_CACHE);
  } catch {
    return null;
  }
}

/**
 * Fetches `url` from the spine cache, falling back to the network once and
 * storing the result. Rejects on a non-OK response with nothing cached.
 */
export async function cachedFetch(url: string, options: SpineFetchOptions = {}): Promise<Response> {
  const storage =
    options.cacheStorage !== undefined
      ? options.cacheStorage
      : ((globalThis as { caches?: SpineCacheStorage }).caches ?? null);
  const cache = await openCache(storage);
  const cached = cache ? await cache.match(url) : undefined;
  if (cached) return cached;

  const fetcher = options.fetch ?? ((target: string) => fetch(target));
  const response = await fetcher(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  if (cache) {
    try {
      await cache.put(url, response.clone());
    } catch {
      // Storage quota or an unreadable response: serving it still works.
    }
  }
  return response;
}

/** Drops every cached spine response (the Settings page's Clear cache button). */
export async function clearSpineCache(storage?: SpineCacheStorage | null): Promise<void> {
  const target =
    storage !== undefined ? storage : ((globalThis as { caches?: SpineCacheStorage }).caches ?? null);
  if (!target) return;
  try {
    await target.delete(SPINE_CACHE);
  } catch {
    // Nothing to clear.
  }
}
