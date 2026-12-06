import type * as aolib from "aolib-ts";
import { PreloadedAssets } from "./PreloadedAssets";
import type { Model3dInfo } from "../mmd/types";
import type { SpineInfo } from "../spine/types";

/**
 * The viewport's in-character message state. Composed as the incoming
 * MS broadcast packet plus a render-state overlay — display-safe
 * transforms of a few packet fields, character-derived display data
 * that doesn't live on the wire, and chat-tick render-loop state.
 */
export type ChatMsg = aolib.packets.MSToClient & {
  // Display-safe versions of packet fields (shadow the raw value when
  // the name matches; new fields otherwise).
  content: string;
  name: string;
  sprite: string;
  sound: string;
  preanim: string;
  showname: string;
  paired_name: string;
  paired_emote: string;
  effects: string[];

  // Character-derived display data (from the speaking character's char.ini).
  nameplate: string;
  chatbox: string;
  blips: string;

  // Chat-tick render-loop state.
  parsed?: HTMLSpanElement[];
  preloadedAssets?: PreloadedAssets;
  /** Resolved 3D render data when the speaking character is an MMD model. */
  model3d?: Model3dInfo | null;
  /** Resolved render data when the speaking character is a spine model. */
  modelSpine?: SpineInfo | null;
  /** Resolved render data when the PAIRED character streams a persona. */
  modelSpinePair?: SpineInfo | null;
  startpreanim?: boolean;
  startspeaking?: boolean;
  preanimdelay?: number;
  speed: number;
};
