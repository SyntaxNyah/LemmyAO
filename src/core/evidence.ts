import { reactive } from "@vue/reactivity";
import vanillaEvidence from "../constants/evidence";
import { parseBackgroundImageListing } from "../utils/parseBackgroundImageListing";
import { state } from "./state";
import { on } from "./events";

type Fetch = (url: string) => Promise<Response>;

/** URL of an evidence image on the asset host. */
export const evidenceUrl = (image: string) =>
  `${state.server.assetHost}evidence/${encodeURI(image.toLowerCase())}`;

/** Image files known to the asset host, for picking one when adding evidence. */
export const evidenceImages = reactive({
  names: [...vanillaEvidence] as string[],
  loading: false,
  /** The server's lists have been merged at least once. */
  loaded: false,
});

/** The URL of the asset host's evidence folder, with a trailing slash. */
export const evidenceFolder = (host: string) => `${host}evidence/`;

async function text(fetchFn: Fetch, url: string) {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

/**
 * Collects evidence names from the asset host's evidence.json, its evidence/
 * folder listing (when the web server shows one) and the bundled vanilla
 * list, the same way backgrounds are discovered. Either remote source may be
 * missing; the evidence folder is a flat image listing in the autoindex
 * format the background image parser already understands.
 */
export async function loadEvidenceImages(fetchFn: Fetch = fetch) {
  const host = state.server.assetHost;
  evidenceImages.loading = true;
  const [list, listing] = await Promise.allSettled([
    text(fetchFn, `${host}evidence.json`).then((t) => JSON.parse(t) as unknown),
    text(fetchFn, evidenceFolder(host)).then(parseBackgroundImageListing),
  ]);
  const found = new Map<string, string>();
  const add = (name: unknown) => {
    if (typeof name === "string" && name.trim()) found.set(name.toLowerCase(), found.get(name.toLowerCase()) ?? name);
  };
  if (list.status === "fulfilled" && Array.isArray(list.value)) list.value.forEach(add);
  if (listing.status === "fulfilled") listing.value.forEach(add);
  vanillaEvidence.forEach(add);
  if (host !== state.server.assetHost) return;
  evidenceImages.names = [...found.values()].sort((a, b) => a.localeCompare(b));
  evidenceImages.loading = false;
  evidenceImages.loaded = true;
}

on("joined", () => {
  loadEvidenceImages();
});
