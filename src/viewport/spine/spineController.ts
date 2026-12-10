import {
  applyDefaultSkin,
  createSpineScene,
  fitSpine,
  loadSpine,
  type LoadedSpine,
  type SpineScene,
} from "../../spine/runtime";
import {
  animationDurationMs,
  findAnimation,
  isLiveTrack,
  isOverlayAnimation,
  resolveAnimation,
  resolveIdle,
  resolveTalkAnimation,
  validLoopStart,
  type SpineTrackLike,
} from "../../spine/animations";
import { resolveShinyCostume } from "../../spine/shinycolors";
import { resolveNikkeCostume } from "../../spine/nikke";
import { resolveArkCostume } from "../../spine/arknights";
import { resolveCounterCostume } from "../../spine/counterside";
import { resolveTrickcalCostume } from "../../spine/trickcal";
import { ZOOM_DEFAULT, type WirePersona } from "../../spine/persona";
import { chatboxFloor, panSpineTransform } from "../../spine/zoom";
import type { SpineInfo } from "./types";

/** Talking layers on a high track so a persona's animation mix can't collide. */
const TALK_TRACK = 64;

/** A clip's length in seconds (0 when the skeleton doesn't list it). */
function clipDuration(asset: LoadedSpine, name: string): number {
  return asset.animations.find((animation) => animation.name === name)?.duration ?? 0;
}

/**
 * The clip's static `loop_start` when it is safe to seek to (before the clip
 * ends). A value at/past the duration would complete the track instantly and
 * read as a freeze/jitter, so it is treated as "no loop point".
 */
function knownLoopStart(asset: LoadedSpine, name: string): number | undefined {
  return validLoopStart(asset.loopStarts.get(name), clipDuration(asset, name));
}

/**
 * Owns a single PIXI scene that renders spine (.json/.atlas/.png) characters
 * in place of the 2D sprite. One canvas is reparented into whichever
 * `.client_char` slot is speaking, so the courtroom flip/offset/pan DOM logic
 * applies unchanged.
 *
 * Emotes map to skeleton animations by name (falling back to `wait`, then the
 * first animation); a ticked preanim plays its animation once before the
 * loop, and talking layers a `talk`-ish animation on a second track.
 */
export class SpineController {
  private canvas: HTMLCanvasElement;
  private scene: SpineScene;
  private models = new Map<string, Promise<LoadedSpine | null>>();
  private active: LoadedSpine | null = null;
  private playingEmote: SpineInfo | null = null;
  /** The persona body animation whose end should restart from its loop_start. */
  private personaLoop: { asset: LoadedSpine; animation: string } | null = null;
  private talking = false;
  /** The persona already animates the mouth (a lip_ overlay): no talk layer. */
  private talkSuppressed = false;
  /** Persona zoom factor (1 = 100%); every client renders the same zoom. */
  private zoom = 1;
  /** Position-pad offset (percent of the stage), applied as a render pan. */
  private offset = { x: 0, y: 0 };
  /** The offset currently baked into the spine's position. */
  private appliedOffset = { x: 0, y: 0 };
  /** Last framing inputs: the rig re-fits only when one of these changes. */
  private lastFit: {
    asset: LoadedSpine | null;
    width: number;
    height: number;
    zoom: number;
    pivotY: number | undefined;
  } = { asset: null, width: 0, height: 0, zoom: -1, pivotY: undefined };
  /** The fitted (pre-pan) spine position, so pans don't need a re-fit. */
  private fitBase: { x: number; y: number } | null = null;
  /** Frames accumulated for the idle safety net (~2 checks a second). */
  private idleGuard = 0;
  /** Guards the safety net against re-entering an in-flight playEmote. */
  private healing = false;
  private host = "";

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "client_char_spine";
    this.scene = createSpineScene(this.canvas);
    // Opt-in probe for tests/tools plus the terminal-live safety net: any
    // visible rig without an advancing track re-issues its last plan about
    // twice a second, so a freeze repairs itself (no Preanim tick needed).
    this.scene.app.ticker.add((delta) => {
      if ((window as unknown as { __spineProbe?: boolean }).__spineProbe) {
        const track = this.active?.spine.state.tracks[0] as
          | { trackTime?: number; animation?: { name?: string } }
          | null
          | undefined;
        this.canvas.dataset.spineTime = track ? String(track.trackTime ?? 0) : "";
        this.canvas.dataset.spineAnim = track?.animation?.name ?? "";
        const talk = this.active?.spine.state.tracks[TALK_TRACK] as
          | { trackTime?: number; animation?: { name?: string } }
          | null
          | undefined;
        this.canvas.dataset.spineTalkAnim = talk?.animation?.name ?? "";
      }
      this.idleGuard += delta;
      if (this.idleGuard >= 30) {
        this.idleGuard = 0;
        this.ensureLive();
      }
    });
    // The canvas starts detached at the default 300x150; resize once attached
    // and laid out (and on later slot resizes) so it isn't blurry. Deferred to
    // the next frame to avoid ResizeObserver loop errors (as with the MMD one).
    new ResizeObserver(() => requestAnimationFrame(() => this.resizeCanvas())).observe(this.canvas);
  }

  private characterFolder(name: string): string {
    return `${this.host}characters/${encodeURI(name.toLowerCase())}/`;
  }

  private resizeCanvas(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.scene.resize(width, height);
    if (!this.active) return;
    const pivotY = this.zoomFloor();
    const last = this.lastFit;
    // Re-fit only when something framing-relevant changed: the model, the
    // canvas, the zoom, or the chatbox line. Poses and messages never re-fit,
    // so animations can't make the character jump between messages.
    if (
      last.asset !== this.active ||
      last.width !== width ||
      last.height !== height ||
      last.zoom !== this.zoom ||
      last.pivotY !== pivotY
    ) {
      fitSpine(this.active.spine, width, height, 0.92, this.zoom, pivotY, this.active.fitBounds);
      this.fitBase = { x: this.active.spine.position.x, y: this.active.spine.position.y };
      this.lastFit = { asset: this.active, width, height, zoom: this.zoom, pivotY };
      this.canvas.dataset.spineScale = String(this.active.spine.scale.x);
    }
    // The Position pad pans the character like a sprite. The slot itself
    // never moves for spine messages, so this is a render translation.
    if (this.fitBase) {
      const panned = panSpineTransform(this.fitBase, width, height, this.offset);
      this.active.spine.position.set(panned.x, panned.y);
    }
    this.appliedOffset = { ...this.offset };
    this.canvas.dataset.spineOffsetX = String(this.offset.x);
    this.canvas.dataset.spineOffsetY = String(this.offset.y);
    this.canvas.dataset.spineZoom = String(Math.round(this.zoom * 100));
  }

  /** The message's Position-pad offset, in percent of the stage. */
  setOffset(offset: { x?: number; y?: number } | null | undefined): void {
    this.offset = { x: Number(offset?.x ?? 0) || 0, y: Number(offset?.y ?? 0) || 0 };
  }

  /**
   * Applies the unsent draft offset/zoom locally, so the viewport shows the
   * WYSIWYG preview after a drag without waiting for a message. The next real
   * message overwrites it through setOffset/show/playEmote.
   */
  setPreview(offset: { x?: number; y?: number } | null | undefined, zoomPercent?: number | null): void {
    this.offset = { x: Number(offset?.x ?? 0) || 0, y: Number(offset?.y ?? 0) || 0 };
    if (zoomPercent != null) {
      const percent = Number(zoomPercent);
      if (Number.isFinite(percent) && percent > 0) this.zoom = percent / 100;
    }
    this.resizeCanvas();
  }

  /**
   * The chatbox's top edge, in canvas pixels: the visible bottom of the stage.
   * Persona zoom pivots on this line instead of the canvas bottom, which sits
   * behind the textbox â€” otherwise the first stretch of zoom happens where
   * nobody can see it. Returns undefined (feet-pivot fallback) when the box
   * isn't rendered or has no layout.
   */
  private zoomFloor(): number | undefined {
    return chatboxFloor(this.canvas);
  }

  /** The zoom factor carried by a message/persona (`undefined` = 100%). */
  private zoomFactor(info: SpineInfo | null | undefined): number {
    const percent = Number(info?.zoom ?? ZOOM_DEFAULT);
    return Number.isFinite(percent) && percent > 0 ? percent / 100 : 1;
  }

  /**
   * Loads the skeleton for a message and resolves its animations so the
   * timeline can wait for the preanim. Returns null (falling back to sprites)
   * if the model can't load.
   */
  async preload(
    host: string,
    charName: string,
    modelFile: string,
    emote: string,
    preanim: string | null,
    playPreanim: boolean,
  ): Promise<SpineInfo | null> {
    this.host = host;
    const asset = await this.loadModel(charName, modelFile);
    if (!asset) return null;
    // Only a real matching animation counts as a preanim (no fallbacks); its
    // length delays talking so the loop starts with the text.
    const intro = playPreanim && preanim ? findAnimation(asset.animations, preanim) : null;
    return {
      charName,
      modelFile,
      emote,
      preanim: intro,
      playPreanim,
      preanimDurationMs: animationDurationMs(asset.animations, intro),
    };
  }

  /**
   * Loads the exact costume a Live2D persona names (its folder path travels on
   * the wire, so `stand` vs `stand_costume` can't be confused) and its emote.
   * `playPreanim` is the sender's Preanim checkbox: whether the clip's intro
   * plays before its loop segment.
   */
  async preloadStreamed(
    host: string,
    charName: string,
    persona: WirePersona,
    playPreanim: boolean,
    options: { pair?: boolean } = {},
  ): Promise<SpineInfo | null> {
    this.host = host;
    // The persona's path names its source: ShinyColors folders stream through
    // the proxy; Nikke, Arknights and Counter:Side paths stream from their own hosts.
    const modelFile =
      persona.path.startsWith("nikke/") ||
      persona.path.startsWith("arknights/") ||
      persona.path.startsWith("counter/") ||
      persona.path.startsWith("trickcal/")
        ? persona.path
        : `shinycolors:${persona.path}`;
    const asset = await this.loadModel(charName, modelFile);
    if (!asset) return null;
    const body =
      findAnimation(asset.animations, persona.body) ?? resolveIdle(asset.animations);
    if (!body) return null;
    // A pair character keeps its owner's chosen body (looped by the playback
    // rules) but never layers face/lip overlays â€” it isn't the one speaking.
    const overlays = options.pair
      ? []
      : persona.overlays
        .map((name) => findAnimation(asset.animations, name))
        .filter((name): name is string => !!name && isOverlayAnimation(name));
    return {
      charName,
      modelFile,
      emote: body,
      preanim: null,
      playPreanim,
      preanimDurationMs: 0,
      animation: body,
      overlays,
      costumePath: persona.path,
      zoom: persona.zoom,
    };
  }

  /** Reparents the render canvas into the active character slot. */
  place(container: HTMLElement): void {
    if (this.canvas.parentElement !== container) {
      container.appendChild(this.canvas);
    }
    this.canvas.style.display = "";
    this.resizeCanvas();
  }

  /** Makes the message's skeleton the one on stage and frames it. */
  async show(info: SpineInfo): Promise<void> {
    const asset = await this.loadModel(info.charName, info.modelFile);
    if (!asset) return;
    this.zoom = this.zoomFactor(info);
    if (this.active && this.active !== asset) {
      this.scene.app.stage.removeChild(this.active.spine);
    }
    if (!asset.spine.parent) {
      this.scene.app.stage.addChild(asset.spine);
    }
    applyDefaultSkin(asset.spine, asset.defaultSkin);
    this.active = asset;
    this.resizeCanvas();
  }

  /**
   * Plays an emote: [preanim intro once] -> loop(emote), keeping the talking
   * overlay in sync. Replaying the same emote is a no-op unless the sender
   * ticked the preanim box, which replays the intro.
   */
  async playEmote(info: SpineInfo): Promise<void> {
    const asset = this.active ?? (await this.loadModel(info.charName, info.modelFile));
    if (!asset) return;
    // A persona carries its zoom on every message: re-frame when it changes,
    // even if the animation itself is a repeat. The Position offset pans the
    // render, so a new offset re-frames too.
    const zoom = this.zoomFactor(info);
    if (
      zoom !== this.zoom ||
      this.offset.x !== this.appliedOffset.x ||
      this.offset.y !== this.appliedOffset.y
    ) {
      this.zoom = zoom;
      this.resizeCanvas();
    }
    const previous = this.playingEmote;
    const sameEmote =
      !!previous &&
      previous.charName === info.charName &&
      previous.emote === info.emote &&
      (previous.animation ?? "") === (info.animation ?? "") &&
      (previous.overlays?.join("+") ?? "") === (info.overlays?.join("+") ?? "");
    // A repeat only skips the replay while the expected clip is genuinely
    // still running: a finished one-shot track sits in the list forever, and
    // skipping then left the rig stuck on its last frame.
    const expected = previous
      ? (previous.animation ?? resolveAnimation(asset.animations, previous.emote) ?? previous.emote)
      : "";
    if (sameEmote && !info.playPreanim && this.hasLiveTrack(asset, expected)) return;

    const state = asset.spine.state;
    state.clearTracks();
    (asset.spine.skeleton as { setToSetupPose?: () => void }).setToSetupPose?.();
    this.personaLoop = null;

    if (info.animation) {
      // A persona: one body animation plus any face_/lip_/eye_ overlays, which
      // merge cleanly on their own tracks. Two body animations would fight.
      const idle = resolveIdle(asset.animations);
      const body = findAnimation(asset.animations, info.animation) ?? idle;
      const overlays = info.overlays ?? [];
      overlays.forEach((name, track) => state.setAnimation(1 + track, name, true));
      this.talkSuppressed = overlays.some((name) => /^lip_/i.test(name));

      if (!body || body === idle) {
        if (body) state.setAnimation(0, body, true);
      } else {
        // The clip's `loop_start` marker (read from the skeleton JSON, never
        // an inflated event time) marks where it repeats: the intro plays per
        // the sender's Preanim box and the clip then keeps looping from that
        // point instead of snapping back to wait. Only the loop restarts skip
        // the intro; an unticked Preanim box skips it up front. Clips without
        // a usable marker loop whole instead of holding a frame.
        const loopStart = knownLoopStart(asset, body);
        const track = state.setAnimation(0, body, false);
        // Arm the loop even when the static value is missing: the first play
        // can teach it (the listener records a normalized loop_start) and the
        // completion handler restarts from it.
        this.personaLoop = { asset, animation: body };
        if (loopStart !== undefined && !info.playPreanim && track) {
          (track as { trackTime?: number }).trackTime = loopStart;
        }
      }
    } else {
      this.talkSuppressed = false;
      const base = resolveAnimation(asset.animations, info.emote);
      if (!base) return;
      const intro = info.preanim ? findAnimation(asset.animations, info.preanim) : null;
      if (intro) {
        state.setAnimation(0, intro, false);
        state.addAnimation(0, base, true, 0);
      } else {
        state.setAnimation(0, base, true);
      }
    }
    if (this.talking) this.startTalk(asset);
    this.playingEmote = info;
  }

  /** Talking is a separate track layered over the emote loop or persona mix. */
  setTalking(on: boolean): void {
    this.talking = on;
    if (!this.active) return;
    if (on) this.startTalk(this.active);
    else this.active.spine.state.clearTrack(TALK_TRACK);
  }

  private startTalk(asset: LoadedSpine): void {
    if (this.talkSuppressed) return;
    const name = resolveTalkAnimation(asset.animations);
    if (name) asset.spine.state.setAnimation(TALK_TRACK, name, true);
  }

  /** True when channel 0 runs a track that is still actually playing. */
  private hasAnyLiveTrack(asset: LoadedSpine): boolean {
    return isLiveTrack(asset.spine.state.tracks[0] as SpineTrackLike | null | undefined);
  }

  /** True when channel 0 runs the expected clip and is still playing. */
  private hasLiveTrack(asset: LoadedSpine, animation: string): boolean {
    if (!animation) return false;
    const track = asset.spine.state.tracks[0] as { animation?: { name?: string } } | null | undefined;
    if (!track || (track.animation?.name ?? "").toLowerCase() !== animation.toLowerCase()) return false;
    return this.hasAnyLiveTrack(asset);
  }

  /**
   * The terminal-live guarantee: a visible rig must always be animating. Any
   * dead end (finished one-shot, cleared tracks, a lost seek) is repaired by
   * re-issuing the last plan; the one-shot path then settles into the idle.
   */
  private ensureLive(): void {
    if (this.healing) return;
    if (!this.active || !this.playingEmote || !this.canvas.isConnected) return;
    if (this.canvas.style.display === "none") return;
    if (this.hasAnyLiveTrack(this.active)) return;
    this.healing = true;
    if ((window as unknown as { __spineProbe?: boolean }).__spineProbe) {
      const replays = Number(this.canvas.dataset.spineReplays ?? "0") || 0;
      this.canvas.dataset.spineReplays = String(replays + 1);
    }
    void this.playEmote({ ...this.playingEmote, playPreanim: false }).finally(() => {
      this.healing = false;
    });
  }

  /** Detaches the canvas and stops animating the active skeleton. */
  hide(): void {
    this.talking = false;
    this.talkSuppressed = false;
    this.personaLoop = null;
    this.playingEmote = null;
    this.zoom = 1;
    this.offset = { x: 0, y: 0 };
    this.lastFit.asset = null;
    this.fitBase = null;
    if (this.active) {
      this.active.spine.state.clearTracks();
      this.scene.app.stage.removeChild(this.active.spine);
      this.active = null;
    }
    this.canvas.style.display = "none";
    if (this.canvas.parentElement) this.canvas.remove();
  }

  private loadModel(charName: string, modelFile: string): Promise<LoadedSpine | null> {
    // The costume is part of the key: one character can stream several.
    const key = `${charName.toLowerCase()}|${modelFile.toLowerCase()}`;
    const cached = this.models.get(key);
    if (cached) return cached;

    const promise = (async (): Promise<LoadedSpine | null> => {
      try {
        // `model = shinycolors:<enzaId|idolId|path>`: the costume is resolved
        // through the (cached) dress-list API and its files stream from the
        // ShinyColors host through the same-origin proxy, cache-first.
        let asset: LoadedSpine;
        if (modelFile.toLowerCase().startsWith("shinycolors:")) {
          const costume = await resolveShinyCostume(modelFile);
          asset = await loadSpine({ jsonUrl: costume.urls.json, atlasUrl: costume.urls.atlas });
        } else if (
          modelFile.toLowerCase().startsWith("nikke:") ||
          modelFile.toLowerCase().startsWith("nikke/")
        ) {
          // Nikke costumes are binary `.skel` files (spine 4.0/4.1) that the
          // host serves CORS-open, so they stream straight from it.
          const costume = resolveNikkeCostume(modelFile);
          asset = await loadSpine({ skelUrl: costume.urls.skel, atlasUrl: costume.urls.atlas });
        } else if (modelFile.toLowerCase().startsWith("arknights/")) {
          // Arknights models are Spine 3.8 binaries from the Ark-Models
          // database; their page images are premultiplied without an atlas
          // `pma:` flag, so the loader is told to blend them as PMA.
          const costume = await resolveArkCostume(modelFile);
          asset = await loadSpine({ skelUrl: costume.urls.skel, atlasUrl: costume.urls.atlas, pma: true });
        } else if (modelFile.toLowerCase().startsWith("counter/")) {
          // Counter:Side models are Spine 3.7 JSON skeletons on the
          // Asset_spine archive (CORS-open raw GitHub).
          const costume = await resolveCounterCostume(modelFile);
          asset = await loadSpine({ jsonUrl: costume.urls.json, atlasUrl: costume.urls.atlas });
        } else if (modelFile.toLowerCase().startsWith("trickcal/")) {
          // Trickcal models are Spine 4.1 binaries with premultiplied pages.
          const costume = await resolveTrickcalCostume(modelFile);
          asset = await loadSpine({
            skelUrl: costume.urls.skel,
            atlasUrl: costume.urls.atlas,
            pma: true,
            defaultSkin: "non-default",
          });
        } else {
          const folder = this.characterFolder(charName);
          const jsonUrl = `${folder}${encodeURI(modelFile)}`;
          // AO asset hosts are fetched directly (no viewer cache here); the
          // files have the same cross-origin requirement as MMD models.
          asset = await loadSpine({
            jsonUrl,
            atlasUrl: jsonUrl.replace(/\.json$/i, ".atlas"),
            fetch: (url) => fetch(url),
          });
        }
        this.watchAnimations(asset);
        return asset;
      } catch (error) {
        console.warn(`Failed to load the spine model for ${charName}:`, error);
        return null;
      }
    })();

    this.models.set(key, promise);
    return promise;
  }

  /**
   * Learns each clip's `loop_start` event time (seconds) and restarts a
   * persona body from that point when the clip ends, so emotes loop in their
   * authored segment instead of snapping back to the idle mid-gesture.
   *
   * The static JSON value always wins. The event only fills a gap, and its
   * time is normalized into the clip's own span first: on a whole-clip loop
   * the track's `trackTime` keeps growing past the duration, and storing that
   * inflated value made later plays seek past the end — the freeze Luka saw.
   */
  private watchAnimations(asset: LoadedSpine): void {
    asset.spine.state.addListener({
      event: (entry, event) => {
        const name = (event as { data?: { name?: string } } | null)?.data?.name;
        const track = entry as { animation?: { name?: string }; trackTime?: number } | null;
        const animation = track?.animation?.name;
        if (name !== "loop_start" || !animation) return;
        if (knownLoopStart(asset, animation) !== undefined) return;
        const duration = clipDuration(asset, animation);
        const time = Math.max(0, track?.trackTime ?? 0);
        const start = duration > 0 ? time % duration : time;
        if (duration > 0 && start >= duration) return;
        asset.loopStarts.set(animation, start);
      },
      complete: (entry) => this.onBodyComplete(asset, entry as unknown),
    });
  }

  private onBodyComplete(asset: LoadedSpine, entry: unknown): void {
    const track = entry as { trackIndex?: number; animation?: { name?: string } } | null;
    if ((track?.trackIndex ?? 0) !== 0) return;
    const loop = this.personaLoop;
    if (!loop || loop.asset !== asset || loop.animation !== track?.animation?.name) return;
    const loopStart = knownLoopStart(asset, loop.animation);
    if (loopStart === undefined) {
      // No authored loop point: loop the whole clip so it never holds a frame.
      asset.spine.state.setAnimation(0, loop.animation, true);
      this.personaLoop = null;
      return;
    }
    const next = asset.spine.state.setAnimation(0, loop.animation, false);
    if (next) (next as { trackTime?: number }).trackTime = loopStart;
  }
}
