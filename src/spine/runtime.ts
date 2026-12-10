/**
 * PIXI + pixi-spine loading shared by courtroom characters and the Settings
 * viewer.
 *
 * This module statically imports PIXI, so it is only ever reached through a
 * dynamic import: a session that never sees a spine character (and never opens
 * the viewer) never downloads it. The skeleton JSON, atlas and page textures
 * are fetched manually (cache-first) and parsed with the runtime that matches
 * the skeleton's version, which keeps every response under our own caching.
 */

import { Application, BaseTexture } from "pixi.js";
import { ALPHA_MODES } from "@pixi/constants";
import { Spine, TextureAtlas } from "pixi-spine";
import * as spine37 from "@pixi-spine/runtime-3.7";
import * as spine38 from "@pixi-spine/runtime-3.8";
import * as spine40 from "@pixi-spine/runtime-4.0";
import * as spine41 from "@pixi-spine/runtime-4.1";

import { cachedFetch, type SpineFetchOptions } from "./caching";
import { readAnimations, readLoopStarts, type SpineAnimation } from "./animations";
import {
  defaultSkinName,
  spineRuntimeVersion,
  spineVersionFromBinary,
  spinePageUrl,
  sanitizeSpineJson,
  retagSpineJson,
  type DefaultSkinMode,
  type SpineRuntimeVersion,
} from "./spine-files";
import { zoomAboutPivot } from "./zoom";

// The runtime packages share one API surface but not one type identity.
interface SpineParserModule {
  AtlasAttachmentLoader: new (atlas: TextureAtlas) => unknown;
  SkeletonJson: new (loader: unknown, scale?: number) => {
    readSkeletonData(json: unknown): unknown;
  };
  SkeletonBinary: new (loader: unknown) => {
    readSkeletonData(binary: unknown): unknown;
  };
}

const RUNTIMES: Record<SpineRuntimeVersion, SpineParserModule> = {
  "3.7": spine37 as unknown as SpineParserModule,
  "3.8": spine38 as unknown as SpineParserModule,
  "4.0": spine40 as unknown as SpineParserModule,
  "4.1": spine41 as unknown as SpineParserModule,
};

type Fetcher = (url: string) => Promise<Response>;

/**
 * Backing-store multiplier for the spine canvas. Rendering at 2x the CSS size
 * and letting the browser downsample it keeps zoomed personas crisp; the
 * cost is ~4x fragment work on this canvas only (the PIXI app is lazy-loaded
 * and 2D sessions never reach it). Capped at 3 so retina phones don't end up
 * rendering at 8x.
 */
const SPINE_RENDER_SCALE = 2;

/** A transparent PIXI application on a canvas we own. */
export interface SpineScene {
  app: Application;
  canvas: HTMLCanvasElement;
  resize(width: number, height: number): void;
  destroy(): void;
}

/** Creates the PIXI application (throws when WebGL is unavailable). */
export function createSpineScene(canvas: HTMLCanvasElement): SpineScene {
  const app = new Application({
    view: canvas,
    backgroundAlpha: 0,
    antialias: true,
    width: Math.max(1, canvas.clientWidth || canvas.width),
    height: Math.max(1, canvas.clientHeight || canvas.height),
    // Render well above CSS size so high zoom stays crisp; the stylesheet
    // keeps the element at the slot's size and the browser downsamples.
    resolution: Math.min(3, Math.max(2, (window.devicePixelRatio || 1) * SPINE_RENDER_SCALE)),
    autoDensity: false,
  });
  return {
    app,
    canvas,
    resize(width: number, height: number): void {
      app.renderer.resize(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
    },
    destroy(): void {
      // The canvas stays ours; the stage's textures are the loaded skeleton's.
      app.destroy(false, { children: true });
    },
  };
}

export interface LoadSpineOptions {
  /** JSON skeleton URL (`.json`); give this or `skelUrl`. */
  jsonUrl?: string;
  /** Binary skeleton URL (`.skel`, spine 3.8/4.0/4.1); give this or `jsonUrl`. */
  skelUrl?: string;
  atlasUrl: string;
  /** Response fetcher; defaults to the shared cache-first one. */
  fetch?: Fetcher;
  /** Cache storage override (tests pass null to stay off the Cache API). */
  cacheStorage?: SpineFetchOptions["cacheStorage"];
  /**
   * The page images are premultiplied without an atlas `pma:` flag (the
   * Arknights models are exported that way). Tells PIXI to blend them as PMA.
   */
  pma?: boolean;
  /**
   * How to choose the skeleton's internal setup skin. Trickcal exports can
   * carry a placeholder `default` ahead of the real skin, so they opt into
   * `non-default`.
   */
  defaultSkin?: DefaultSkinMode;
}

/** A binary skeleton that is really JSON (some hosts rename the file). */
function looksLikeJson(bytes: Uint8Array): boolean {
  for (const byte of bytes.subarray(0, 16)) {
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0xef || byte === 0xbb || byte === 0xbf) continue;
    return byte === 0x7b; // "{"
  }
  return false;
}

/**
 * Parses a JSON skeleton with the runtime its version names. Some exports carry
 * timelines the 3.7 parser rejects (a missing zero-frame `time` yields a NaN
 * duration; the Counter:Side archive has such models), so the JSON is
 * sanitized first and the sibling runtime is tried before giving up.
 */
function readJsonSkeleton(json: unknown, atlas: TextureAtlas, source: string): unknown {
  const data = sanitizeSpineJson(json);
  const version = String((data as { skeleton?: { spine?: unknown } } | null)?.skeleton?.spine ?? "");
  const declared = spineRuntimeVersion(version) ?? "3.7";
  const family: SpineRuntimeVersion[] =
    declared === "3.7" || declared === "3.8" ? ["3.7", "3.8"] : ["4.0", "4.1"];
  let lastError: unknown;
  for (const candidate of [declared, ...family.filter((entry) => entry !== declared)]) {
    const runtime = RUNTIMES[candidate];
    const input = candidate === declared ? data : retagSpineJson(data, candidate);
    try {
      return new runtime.SkeletonJson(new runtime.AtlasAttachmentLoader(atlas)).readSkeletonData(input);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(
    `Could not parse the spine skeleton ${source}: ${(lastError as Error | null)?.message ?? "unknown error"}`,
  );
}

export interface LoadedSpine {
  spine: Spine;
  animations: SpineAnimation[];
  /** First `loop_start` event time (seconds) per animation, learned while playing. */
  loopStarts: Map<string, number>;
  /** The skeleton's `skeleton.spine` version string ("" when missing). */
  version: string;
  /** How callers should pick the skeleton's internal setup skin. */
  defaultSkin?: DefaultSkinMode;
  /**
   * Pose bounds measured once at the setup pose. Framing uses these so the
   * scale never depends on what frame an animation happens to be on.
   */
  fitBounds: { x: number; y: number; width: number; height: number };
  destroy(): void;
}

async function loadBaseTexture(blob: Blob, pma = false): Promise<BaseTexture> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    if (typeof image.decode === "function") {
      await image.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("The spine page image failed to decode."));
      });
    }
    const texture = BaseTexture.from(image);
    // Premultiplied pages without an atlas flag would blend with halos.
    if (pma) texture.alphaMode = ALPHA_MODES.PMA;
    return texture;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Loads an atlas and its page textures. Every page comes through the fetcher
 * (the Cache API in the viewer), so a cached costume never touches the host.
 */
async function loadAtlas(atlasText: string, atlasUrl: string, fetcher: Fetcher, pma = false): Promise<TextureAtlas> {
  return new Promise((resolve, reject) => {
    new TextureAtlas(
      atlasText,
      (pageName: string, callback: (texture: BaseTexture | null) => void) => {
        const url = spinePageUrl(pageName, atlasUrl);
        fetcher(url)
          .then((response) => {
            if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
            return response.blob();
          })
          .then((blob) => loadBaseTexture(blob, pma))
          .then((texture) => callback(texture))
          .catch((error) => {
            console.warn(`spine: could not load ${url}`, error);
            callback(null);
          });
      },
      (atlas: TextureAtlas | null) => {
        if (!atlas || atlas.pages.length === 0) {
          reject(new Error("The spine atlas has no loadable textures."));
          return;
        }
        resolve(atlas);
      },
    );
  });
}

/** Loads and parses a skeleton (+atlas+textures) into a drawable Spine. */
export async function loadSpine(options: LoadSpineOptions): Promise<LoadedSpine> {
  const source = options.skelUrl ?? options.jsonUrl;
  if (!source || (options.skelUrl && options.jsonUrl)) {
    throw new Error("loadSpine needs exactly one of jsonUrl or skelUrl.");
  }
  const fetcher: Fetcher =
    options.fetch ?? ((url: string) => cachedFetch(url, { cacheStorage: options.cacheStorage }));

  const [sourceResponse, atlasResponse] = await Promise.all([
    fetcher(source),
    fetcher(options.atlasUrl),
  ]);
  if (!sourceResponse.ok) {
    throw new Error(`Could not load ${source} (HTTP ${sourceResponse.status}).`);
  }
  if (!atlasResponse.ok) {
    throw new Error(`Could not load ${options.atlasUrl} (HTTP ${atlasResponse.status}).`);
  }
  const atlas = await loadAtlas(await atlasResponse.text(), options.atlasUrl, fetcher, options.pma === true);

  let version: string;
  let skeletonData: unknown;
  let json: unknown;
  if (options.skelUrl) {
    const bytes = new Uint8Array(await sourceResponse.arrayBuffer());
    if (looksLikeJson(bytes)) {
      // Some hosts serve JSON under a `.skel` name; the sniff keeps them usable.
      json = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      version = String((json as { skeleton?: { spine?: unknown } } | null)?.skeleton?.spine ?? "");
      skeletonData = readJsonSkeleton(json, atlas, source);
    } else {
      version = spineVersionFromBinary(bytes);
      const runtimeVersion = spineRuntimeVersion(version);
      if (!runtimeVersion) {
        throw new Error(`Unsupported spine version "${version || "?"}" in ${source}.`);
      }
      const runtime = RUNTIMES[runtimeVersion];
      if (!runtime.SkeletonBinary) {
        // The 3.7 package has no binary reader; only 4.x ships one.
        throw new Error(`Binary skeletons are not supported for spine ${version} (${source}).`);
      }
      try {
        skeletonData = new runtime.SkeletonBinary(new runtime.AtlasAttachmentLoader(atlas)).readSkeletonData(bytes);
      } catch (error) {
        throw new Error(`Could not parse the spine skeleton ${source}: ${(error as Error).message}`);
      }
    }
  } else {
    json = await sourceResponse.json();
    version = String((json as { skeleton?: { spine?: unknown } } | null)?.skeleton?.spine ?? "");
    skeletonData = readJsonSkeleton(json, atlas, source);
  }

  const spine = new Spine(skeletonData as never);
  spine.autoUpdate = true;
  // Measure the framing bounds NOW, while the skeleton is still in its setup
  // pose: animated poses change the bounds, and fitting on those made the
  // character randomly resize between messages.
  (spine as unknown as { update?: (dt: number) => void }).update?.(0);
  const local = spine.getLocalBounds();
  const fitBounds = {
    x: local.x,
    y: local.y,
    width: local.width,
    height: local.height,
  };

  // The ShinyColors `loop_start` marker lives in each clip's event timeline:
  // read it statically so an unticked Preanim can skip the intro on the very
  // first play. The parsed timelines can miss it when the skeleton's event
  // data isn't declared top-level, so fold in values read from the raw JSON.
  const loopStarts = readLoopStarts(skeletonData);
  if (json) {
    for (const [name, start] of readLoopStarts(json)) {
      if (!loopStarts.has(name)) loopStarts.set(name, start);
    }
  }
  return {
    spine,
    animations: readAnimations(skeletonData),
    loopStarts,
    version,
    defaultSkin: options.defaultSkin ?? "normal",
    fitBounds,
    destroy(): void {
      spine.destroy({ children: true });
      atlas.dispose();
    },
  };
}

/** Applies the skeleton's normal/default skin when it has one. */
export function applyDefaultSkin(spine: Spine, mode: DefaultSkinMode = "normal"): void {
  const data = (spine.skeleton as { data?: { skins?: { name?: unknown }[] } } | undefined)?.data;
  const skeleton = spine.skeleton as unknown as { setSkinByName?: (name: string) => void };
  if (!skeleton || typeof skeleton.setSkinByName !== "function") return;
  const skin = defaultSkinName((data?.skins ?? []).map((entry) => entry?.name), mode);
  if (!skin) return;
  try {
    skeleton.setSkinByName(skin);
  } catch {
    // A skeleton with odd skin data still renders in its setup pose.
  }
}

/**
 * Scales and positions a skeleton inside a viewport.
 *
 * `bounds` are the framing bounds measured once at load (`LoadedSpine.fitBounds`);
 * when omitted the current pose is measured (kept for callers without a cache).
 * `zoom` (a factor, 1 = 100%) grows the rig about its horizontal center and
 * its feet line. `pivotY`, when given, replaces the feet line as the vertical
 * zoom pivot: the courtroom passes the chatbox's top edge here, so the zoom
 * camera pivots on the visible band instead of the canvas bottom (which sits
 * behind the textbox).
 */
export function fitSpine(
  spine: Spine,
  width: number,
  height: number,
  margin = 0.92,
  zoom = 1,
  pivotY?: number,
  bounds?: { x: number; y: number; width: number; height: number },
): void {
  // Without cached bounds, apply the current state so the bounds reflect the
  // current pose rather than the bind pose the skeleton is constructed in.
  if (!bounds) (spine as unknown as { update?: (dt: number) => void }).update?.(0);
  spine.position.set(0, 0);
  spine.scale.set(1);
  const local = bounds ?? spine.getLocalBounds();
  const skeleton = spine.spineData as { width?: number; height?: number } | undefined;
  const w = local.width > 0 ? local.width : Math.max(1, skeleton?.width ?? 1);
  const h = local.height > 0 ? local.height : Math.max(1, skeleton?.height ?? 1);
  const scale = Math.min(width / w, height / h) * margin;
  if (!Number.isFinite(scale) || scale <= 0) return;
  const base = {
    scale,
    x: (width - w * scale) / 2 - local.x * scale,
    y: (height - h * scale) / 2 - local.y * scale,
  };
  const feet = base.y + (local.y + h) * scale;
  const fit = zoomAboutPivot(
    base,
    base.x + (local.x + w / 2) * scale,
    Number.isFinite(pivotY) ? pivotY! : feet,
    zoom,
  );
  spine.scale.set(fit.scale);
  spine.position.set(fit.x, fit.y);
}

