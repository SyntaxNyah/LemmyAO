import { Side } from "aolib-ts";
import transparentPng from "../../constants/transparentPng";
import { charLayer } from "../elements";
import { viewportState } from "../state";
import { getSpineController, existingSpineController, type SpineSlot } from "./index";
import { SpineInfo, SpineState } from "./types";
import { applyLocalCharacterPreview } from "../../ui/client/localCharacterPreview";

/**
 * Applies one emote phase to the main (speaker) character slot for a spine
 * character. The emote itself (preanim intro -> loop) starts once in
 * setupSpineCharacterSlot; here the phases only toggle the talking animation.
 * Pair characters stream a persona too but never talk, so they are ignored.
 */
export function applySpineEmote(state: SpineState, pair: boolean, _side: Side): void {
  const chatmsg = viewportState.chatmsg;
  if (pair || !chatmsg?.modelSpine) return;
  // preanim is part of the emote start (setupSpineCharacterSlot); ignore here.
  if (state === "preanim") return;
  getSpineController().then((controller) => controller?.setTalking(state === "talking"));
}

/**
 * Places and shows the spine characters for this message: the speaker's in the
 * active slot and, when the paired character streams a persona, a second one
 * in the pair slot. Either slot falls back to sprites when its model is null.
 * Called once per message from setScene before its timeline starts.
 */
export function setupSpineCharacterSlot(
  side: Side,
  modelSpine: SpineInfo | null | undefined,
  modelSpinePair?: SpineInfo | null,
): void {
  setupSlot(side, modelSpine, "char", false);
  setupSlot(side, modelSpinePair, "pair", true);
}

/** Mounts (or tears down) one slot's spine canvas for the message. */
function setupSlot(
  side: Side,
  modelSpine: SpineInfo | null | undefined,
  slot: SpineSlot,
  pair: boolean,
): void {
  if (!modelSpine) {
    // Only tear down if the runtime already exists — a plain 2D message
    // must never trigger the PIXI import.
    existingSpineController(slot)?.hide();
    return;
  }
  getSpineController(slot).then(async (controller) => {
    if (!controller) return;
    const chatmsg = viewportState.chatmsg;
    // The Position pad offset arrives per message. The canvas always stays
    // glued to its slot; the offset is a render pan on the spine instead.
    controller.setOffset(pair ? chatmsg?.paired_offset : chatmsg?.offset);
    const { container, img } = charLayer(side, pair);
    // Blank the sprite so it doesn't show behind the skeleton.
    img.src = transparentPng;
    controller.place(container);
    // show() must finish before playEmote so the loop lands on the new skeleton.
    await controller.show(modelSpine);
    controller.playEmote(modelSpine);
    // The controller may have only just loaded; apply the local draft again.
    applyLocalCharacterPreview();
  });
}
