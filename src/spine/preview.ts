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
import { defaultCheckedAnimations, type SpineAnimation } from "./animations";

export interface PreviewResult {
  animations: SpineAnimation[];
  version: string;
  checked: string[];
}

export class SpinePreview {
  private scene: SpineScene | null = null;
  private asset: LoadedSpine | null = null;
  private checked = new Set<string>();
  /** Zoom factor (1 = 100%) applied whenever the skeleton is fitted. */
  private zoom = 1;
  /** Guards against an old costume finishing after a newer one was picked. */
  private generation = 0;

  /** Shows `urls` on `canvas`, replacing whatever was shown before. */
  async show(
    canvas: HTMLCanvasElement,
    urls: { json?: string; skel?: string; atlas: string },
    zoom = 1,
  ): Promise<PreviewResult> {
    const generation = ++this.generation;
    this.dropAsset();
    this.zoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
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
        ? await loadSpine({ skelUrl: urls.skel, atlasUrl: urls.atlas })
        : await loadSpine({ jsonUrl: urls.json ?? "", atlasUrl: urls.atlas });
      if (generation !== this.generation) {
        asset.destroy();
        throw new Error("Superseded by a newer costume.");
      }
      applyDefaultSkin(asset.spine);
      scene.app.stage.addChild(asset.spine);
      this.asset = asset;
      this.checked = new Set(defaultCheckedAnimations(asset.animations));
      this.resize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height);
      for (const name of this.checked) this.toggle(name, true);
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

  /** Changes the zoom factor (1 = 100%) and re-fits the current skeleton. */
  setZoom(zoom: number): void {
    this.zoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    if (this.scene && this.asset) {
      const canvas = this.scene.canvas;
      fitSpine(
        this.asset.spine,
        Math.max(1, canvas.clientWidth || canvas.width),
        Math.max(1, canvas.clientHeight || canvas.height),
        0.92,
        this.zoom,
        undefined,
        this.asset.fitBounds,
      );
    }
  }

  resize(width: number, height: number): void {
    if (!this.scene || !this.asset) return;
    this.scene.resize(width, height);
    fitSpine(
      this.asset.spine,
      Math.max(1, width),
      Math.max(1, height),
      0.92,
      this.zoom,
      undefined,
      this.asset.fitBounds,
    );
  }

  /** Removes the current skeleton, keeping the PIXI app alive for the next one. */
  clear(): void {
    this.generation++;
    this.dropAsset();
  }

  /** Tears everything down (panel hidden/unmounted, cache cleared). */
  destroy(): void {
    this.generation++;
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
    this.checked.clear();
  }
}
