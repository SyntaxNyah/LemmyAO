/** Emote phase driving which animation a spine character plays. */
export type SpineState = "idle" | "talking" | "preanim";

/**
 * Resolved spine render data for one IC message, computed during asset
 * preload and stashed on the ChatMsg. Holds the character/emote identity,
 * the animation to loop and the measured preanim length so the message
 * timeline stays in step with the sprites.
 */
export interface SpineInfo {
  charName: string;
  /** The char.ini `model = *.json` skeleton file (atlas shares its stem). */
  modelFile: string;
  /** Base loop animation (the emote's anim, resolved to a skeleton animation). */
  emote: string;
  /** Intro animation played once before the loop, or null. */
  preanim: string | null;
  /** The sender ticked the preanim checkbox: replay the intro even on a repeat. */
  playPreanim: boolean;
  /** The intro's length in ms (0 when there is none); talking waits for it. */
  preanimDurationMs: number;
  /**
   * A Live2D persona's chosen emote: played once over the `wait` idle.
   * Null for plain models, which use the emote/preanim mapping instead.
   */
  animation?: string | null;
  /** `face_`/`lip_`/`eye_` overlays layered over the body animation. */
  overlays?: string[] | null;
  /** The streamed costume folder a persona resolved to, or null. */
  costumePath?: string | null;
  /** The persona's zoom percent (50-300, default 100). */
  zoom?: number;
}
