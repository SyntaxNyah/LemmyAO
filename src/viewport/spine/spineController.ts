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
  resolveAnimation,
  resolveTalkAnimation,
} from "../../spine/animations";
import type { SpineInfo } from "./types";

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
  private talking = false;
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
    this.scene.resize(this.canvas.clientWidth, this.canvas.clientHeight);
    if (this.active) fitSpine(this.active.spine, this.canvas.clientWidth, this.canvas.clientHeight);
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
    const previous = this.playingEmote;
    const sameEmote =
      !!previous && previous.charName === info.charName && previous.emote === info.emote;
    if (sameEmote && !info.playPreanim) return;

    const base = resolveAnimation(asset.animations, info.emote);
    if (!base) return;
    const state = asset.spine.state;
    state.clearTracks();
    (asset.spine.skeleton as { setToSetupPose?: () => void }).setToSetupPose?.();
    const intro = info.preanim ? findAnimation(asset.animations, info.preanim) : null;
    if (intro) {
      state.setAnimation(0, intro, false);
      state.addAnimation(0, base, true, 0);
    } else {
      state.setAnimation(0, base, true);
    }
    if (this.talking) this.startTalk(asset);
    this.playingEmote = info;
  }

  /** Talking is a second track layered over the emote loop. */
  setTalking(on: boolean): void {
    this.talking = on;
    if (!this.active) return;
    if (on) this.startTalk(this.active);
    else this.active.spine.state.clearTrack(1);
  }

  private startTalk(asset: LoadedSpine): void {
    const name = resolveTalkAnimation(asset.animations);
    if (name) asset.spine.state.setAnimation(1, name, true);
  }

  /** Detaches the canvas and stops animating the active skeleton. */
  hide(): void {
    this.talking = false;
    this.playingEmote = null;
    if (this.active) {
      this.active.spine.state.clearTracks();
      this.scene.app.stage.removeChild(this.active.spine);
      this.active = null;
    }
    this.canvas.style.display = "none";
    if (this.canvas.parentElement) this.canvas.remove();
  }

  private loadModel(charName: string, modelFile: string): Promise<LoadedSpine | null> {
    const key = charName.toLowerCase();
    const cached = this.models.get(key);
    if (cached) return cached;

    const promise = (async (): Promise<LoadedSpine | null> => {
      try {
        const folder = this.characterFolder(charName);
        const jsonUrl = `${folder}${encodeURI(modelFile)}`;
        const atlasUrl = jsonUrl.replace(/\.json$/i, ".atlas");
        // AO asset hosts are fetched directly (no viewer cache here); the
        // files have the same cross-origin requirement as MMD models.
        return await loadSpine({ jsonUrl, atlasUrl, fetch: (url) => fetch(url) });
      } catch (error) {
        console.warn(`Failed to load the spine model for ${charName}:`, error);
        return null;
      }
    })();

    this.models.set(key, promise);
    return promise;
  }
}
