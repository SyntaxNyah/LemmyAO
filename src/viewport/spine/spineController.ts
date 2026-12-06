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
  isOverlayAnimation,
  resolveAnimation,
  resolveTalkAnimation,
} from "../../spine/animations";
import { resolveShinyCostume } from "../../spine/shinycolors";
import { ZOOM_DEFAULT, type WirePersona } from "../../spine/persona";
import type { SpineInfo } from "./types";

/** Talking layers on a high track so a persona's animation mix can't collide. */
const TALK_TRACK = 64;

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
  private host = "";

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "client_char_spine";
    this.scene = createSpineScene(this.canvas);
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
      this.active.spine.position.set(
        this.fitBase.x + (this.offset.x / 100) * width,
        this.fitBase.y + (this.offset.y / 100) * height,
      );
    }
    this.appliedOffset = { ...this.offset };
  }

  /** The message's Position-pad offset, in percent of the stage. */
  setOffset(offset: { x?: number; y?: number } | null | undefined): void {
    this.offset = { x: Number(offset?.x ?? 0) || 0, y: Number(offset?.y ?? 0) || 0 };
  }

  /**
   * The chatbox's top edge, in canvas pixels: the visible bottom of the stage.
   * Persona zoom pivots on this line instead of the canvas bottom, which sits
   * behind the textbox — otherwise the first stretch of zoom happens where
   * nobody can see it. Returns undefined (feet-pivot fallback) when the box
   * isn't rendered or has no layout.
   */
  private zoomFloor(): number | undefined {
    const height = this.canvas.clientHeight || this.canvas.height;
    if (!height) return undefined;
    const box = document.getElementById("client_chatcontainer");
    if (!box) return undefined;
    const boxRect = box.getBoundingClientRect();
    if (!Number.isFinite(boxRect.height) || boxRect.height <= 0) return undefined;
    const canvasRect = this.canvas.getBoundingClientRect();
    const floor = boxRect.top - canvasRect.top;
    if (!Number.isFinite(floor)) return undefined;
    // Clamp inside the canvas: a collapsed or odd layout still yields a sane
    // pivot rather than pinning the zoom off-screen.
    return Math.min(height, Math.max(height * 0.4, floor));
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
  ): Promise<SpineInfo | null> {
    this.host = host;
    const modelFile = `shinycolors:${persona.path}`;
    const asset = await this.loadModel(charName, modelFile);
    if (!asset) return null;
    const body =
      findAnimation(asset.animations, persona.body) ??
      findAnimation(asset.animations, "wait") ??
      resolveAnimation(asset.animations, "wait");
    if (!body) return null;
    const overlays = persona.overlays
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
    applyDefaultSkin(asset.spine);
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
    if (sameEmote && !info.playPreanim) return;

    const state = asset.spine.state;
    state.clearTracks();
    (asset.spine.skeleton as { setToSetupPose?: () => void }).setToSetupPose?.();
    this.personaLoop = null;

    if (info.animation) {
      // A persona: one body animation plus any face_/lip_/eye_ overlays, which
      // merge cleanly on their own tracks. Two body animations would fight.
      const idle = resolveAnimation(asset.animations, "wait");
      const body = findAnimation(asset.animations, info.animation) ?? idle;
      const overlays = info.overlays ?? [];
      overlays.forEach((name, track) => state.setAnimation(1 + track, name, true));
      this.talkSuppressed = overlays.some((name) => /^lip_/i.test(name));

      if (!body || body === idle) {
        if (body) state.setAnimation(0, body, true);
      } else {
        // The clip's `loop_start` event marks where it repeats: the intro
        // plays (per the sender's Preanim box) and the clip then keeps looping
        // from that point instead of snapping back to wait. Only the loop
        // restarts skip the intro; an unticked Preanim box skips it up front.
        // Clips without a loop_start (skill gestures) play once and hold
        // their last frame — they are meant to be seen briefly.
        const loopStart = asset.loopStarts.get(body);
        const track = state.setAnimation(0, body, false);
        this.personaLoop = null;
        if (loopStart !== undefined) {
          this.personaLoop = { asset, animation: body };
          if (!info.playPreanim && track) (track as { trackTime?: number }).trackTime = loopStart;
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
   */
  private watchAnimations(asset: LoadedSpine): void {
    asset.spine.state.addListener({
      event: (entry, event) => {
        const name = (event as { data?: { name?: string } } | null)?.data?.name;
        const track = entry as { animation?: { name?: string }; trackTime?: number } | null;
        const animation = track?.animation?.name;
        if (name === "loop_start" && animation) {
          asset.loopStarts.set(animation, Math.max(0, track?.trackTime ?? 0));
        }
      },
      complete: (entry) => this.onBodyComplete(asset, entry as unknown),
    });
  }

  private onBodyComplete(asset: LoadedSpine, entry: unknown): void {
    const track = entry as { trackIndex?: number; animation?: { name?: string } } | null;
    if ((track?.trackIndex ?? 0) !== 0) return;
    const loop = this.personaLoop;
    if (!loop || loop.asset !== asset || loop.animation !== track?.animation?.name) return;
    const loopStart = asset.loopStarts.get(loop.animation);
    if (loopStart === undefined) {
      // The clip had no loop point: the queued idle takes over.
      this.personaLoop = null;
      return;
    }
    const next = asset.spine.state.setAnimation(0, loop.animation, false);
    if (next) (next as { trackTime?: number }).trackTime = loopStart;
  }
}
