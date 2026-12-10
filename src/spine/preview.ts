/**
 * The Settings page's costume viewer: one canvas, one loaded skeleton, and
 * a set of per-animation tracks toggled by the checkbox buttons.
 */

import {
  applyDefaultSkin,
  createSpineScene,
  fitSpine,
  loadSpine,
  type LoadedSpine,
  type SpineScene,
} from "./runtime";
import { defaultCheckedAnimations, findAnimation, resolveIdle, type SpineAnimation } from "./animations";
import { onePerCategory } from "./persona";
import {
  cameraTransform,
  clampCameraZoom,
  panSpineTransform,
  zoomAboutPivot,
  type SpineCamera,
} from "./zoom";

export interface PreviewResult {
  animations: SpineAnimation[];
  version: string;
  checked: string[];
}

/** What a viewport-style preview should show, instead of the viewer's checks. */
export interface PreviewMix {
  /** Body clip to loop; null plays the skeleton's own idle. */
  body: string | null;
  /** face_/eye_/lip_ clips layered above the body (one per category). */
  overlays?: readonly string[];
  /**
   * Vertical zoom pivot in canvas pixels (the chatbox top line). Omit for the
   * viewer's feet-line pivot.
   */
  pivotY?: number;
  /** Position-pad offset (percent of the stage), panned inside the canvas. */
  offset?: { x?: number; y?: number };
}

export class SpinePreview {
  private scene: SpineScene | null = null;
  private asset: LoadedSpine | null = null;
  private checked = new Set<string>();
  /** Zoom factor (1 = 100%) applied whenever the skeleton is fitted. */
  private zoom = 1;
  /** Vertical zoom pivot (canvas px); undefined pivots on the feet line. */
  private pivotY: number | undefined;
  /** Render pan in percent of the canvas (the Position pad), like the court. */
  private offset = { x: 0, y: 0 };
  /** Inspection camera (preview only): drag pans, wheel zooms; never sent. */
  private camera: SpineCamera = { scale: 1, x: 0, y: 0 };
  /** The fitted + panned transform, before the camera is composed onto it. */
  private baseFit: { scale: number; x: number; y: number } | null = null;
  /** Guards against an old costume finishing after a newer one was picked. */
  private generation = 0;

  /**
   * Shows `urls` on `canvas`, replacing whatever was shown before. With a
   * `mix`, the skeleton loops one body animation plus overlays (the way the
   * courtroom renders a persona) instead of the viewer's checked animations.
   */
  async show(
    canvas: HTMLCanvasElement,
    urls: { json?: string; skel?: string; atlas: string; pma?: boolean },
    zoom = 1,
    mix?: PreviewMix,
  ): Promise<PreviewResult> {
    const generation = ++this.generation;
    this.dropAsset();
    this.resetCamera();
    this.zoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    this.pivotY = mix?.pivotY;
    this.setOffset(mix?.offset);
    // Reuse the PIXI app when the same canvas keeps serving the viewer; a new
    // costume is just a new skeleton on it.
    let scene = this.scene;
    if (!scene || scene.canvas !== canvas) {
      scene?.destroy();
      scene = createSpineScene(canvas);
      this.scene = scene;
    }

    try {
      const asset = urls.skel
        ? await loadSpine({ skelUrl: urls.skel, atlasUrl: urls.atlas, pma: urls.pma })
        : await loadSpine({ jsonUrl: urls.json ?? "", atlasUrl: urls.atlas, pma: urls.pma });
      if (generation !== this.generation) {
        asset.destroy();
        throw new Error("Superseded by a newer costume.");
      }
      applyDefaultSkin(asset.spine, asset.defaultSkin);
      scene.app.stage.addChild(asset.spine);
      this.asset = asset;
      this.resize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height);
      if (mix) {
        this.playMix(mix.body, mix.overlays ?? []);
      } else {
        this.checked = new Set(defaultCheckedAnimations(asset.animations));
        for (const name of this.checked) this.toggle(name, true);
      }
      return { animations: asset.animations, version: asset.version, checked: [...this.checked] };
    } catch (error) {
      if (generation === this.generation) this.dropAsset();
      throw error;
    }
  }

  /** Plays or stops one animation, each on its own track (like the source viewer). */
  toggle(name: string, on: boolean): void {
    if (!this.asset) return;
    const index = this.asset.animations.findIndex((animation) => animation.name === name);
    if (index < 0) return;
    if (on) {
      this.asset.spine.state.setAnimation(index, name, true);
      this.checked.add(name);
    } else {
      this.asset.spine.state.clearTrack(index);
      this.checked.delete(name);
    }
  }

  /**
   * Replaces the body + overlay mix without reloading the skeleton. Mirrors the
   * courtroom: one body on track 0 and one overlay per category above it, so
   * preview and IC never stack competing body animations.
   */
  setMix(body: string | null, overlays: readonly string[]): void {
    this.playMix(body, overlays);
  }

  /** Changes the zoom factor (1 = 100%) and re-fits the current skeleton. */
  setZoom(zoom: number): void {
    this.zoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    this.refit();
  }

  /** Moves the vertical zoom pivot (canvas px) and re-frames the skeleton. */
  setPivot(pivotY: number | undefined): void {
    this.pivotY = pivotY;
    this.refit();
  }

  /**
   * Pans the fitted skeleton by a Position-pad offset (percent of the canvas).
   * The canvas itself never moves for a spine render — sliding its drawing
   * edge into the rig slices it — so the offset is a render translation.
   */
  setOffset(offset: { x?: number; y?: number } | null | undefined): void {
    this.offset = { x: Number(offset?.x ?? 0) || 0, y: Number(offset?.y ?? 0) || 0 };
    this.refit();
  }

  resize(width: number, height: number): void {
    if (!this.scene) return;
    this.scene.resize(width, height);
    this.refit();
  }

  /** Fits the skeleton, applies the offset pan, then the inspection camera. */
  private refit(): void {
    if (!this.scene || !this.asset) return;
    const canvas = this.scene.canvas;
    const width = Math.max(1, canvas.clientWidth || canvas.width);
    const height = Math.max(1, canvas.clientHeight || canvas.height);
    fitSpine(this.asset.spine, width, height, 0.92, this.zoom, this.pivotY, this.asset.fitBounds);
    const fit = {
      scale: this.asset.spine.scale.x,
      x: this.asset.spine.position.x,
      y: this.asset.spine.position.y,
    };
    this.baseFit = panSpineTransform(fit, width, height, this.offset);
    const viewed = cameraTransform(this.baseFit, this.camera);
    this.asset.spine.scale.set(viewed.scale);
    this.asset.spine.position.set(viewed.x, viewed.y);
    canvas.dataset.viewZoom = String(this.camera.scale);
    canvas.dataset.viewX = String(this.camera.x);
    canvas.dataset.viewY = String(this.camera.y);
  }

  /** Pans the inspection camera by pixels (preview only; never sent). */
  panCamera(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (!dx && !dy)) return;
    this.camera = { scale: this.camera.scale, x: this.camera.x + dx, y: this.camera.y + dy };
    this.refit();
  }

  /**
   * Zooms the inspection camera by `factor`, keeping the canvas point
   * (anchorX, anchorY) fixed (the canvas center when omitted).
   */
  zoomCamera(factor: number, anchorX?: number, anchorY?: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const next = clampCameraZoom(this.camera.scale * factor);
    const applied = next / this.camera.scale;
    if (applied === 1) return;
    const canvas = this.scene?.canvas;
    if (!canvas || !this.baseFit) {
      this.camera = { scale: next, x: this.camera.x, y: this.camera.y };
      return;
    }
    const width = Math.max(1, canvas.clientWidth || canvas.width);
    const height = Math.max(1, canvas.clientHeight || canvas.height);
    const zoomed = zoomAboutPivot(
      cameraTransform(this.baseFit, this.camera),
      anchorX ?? width / 2,
      anchorY ?? height / 2,
      applied,
    );
    this.camera = { scale: next, x: zoomed.x - this.baseFit.x, y: zoomed.y - this.baseFit.y };
    this.refit();
  }

  /** Recenters the inspection camera (new costume, double-click, reset button). */
  resetCamera(): void {
    this.camera = { scale: 1, x: 0, y: 0 };
    this.refit();
  }

  /**
   * Loops one body animation plus face_/eye_/lip_ overlays on tracks above it,
   * the way the courtroom renders a persona (missing names fall back to idle).
   */
  private playMix(body: string | null, overlays: readonly string[]): void {
    if (!this.asset) return;
    const state = this.asset.spine.state;
    state.clearTracks();
    this.checked.clear();
    const chosen = (body ? findAnimation(this.asset.animations, body) : null) ?? resolveIdle(this.asset.animations);
    if (!chosen) return;
    state.setAnimation(0, chosen, true);
    this.checked.add(chosen);
    const names = new Set(this.asset.animations.map((animation) => animation.name));
    let track = 1;
    for (const name of onePerCategory([...overlays])) {
      if (name === chosen || !names.has(name)) continue;
      state.setAnimation(track++, name, true);
      this.checked.add(name);
    }
  }

  /** Removes the current skeleton, keeping the PIXI app alive for the next one. */
  clear(): void {
    this.generation++;
    this.pivotY = undefined;
    this.offset = { x: 0, y: 0 };
    this.camera = { scale: 1, x: 0, y: 0 };
    this.dropAsset();
  }

  /** Tears everything down (panel hidden/unmounted, cache cleared). */
  destroy(): void {
    this.generation++;
    this.pivotY = undefined;
    this.offset = { x: 0, y: 0 };
    this.camera = { scale: 1, x: 0, y: 0 };
    this.dropAsset();
    this.scene?.destroy();
    this.scene = null;
  }

  /** Removes the current skeleton, keeping the PIXI app for the next one. */
  private dropAsset(): void {
    if (this.asset) {
      this.scene?.app.stage.removeChild(this.asset.spine);
      this.asset.destroy();
      this.asset = null;
    }
    this.baseFit = null;
    this.checked.clear();
  }
}
