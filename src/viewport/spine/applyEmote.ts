import { Side } from "aolib-ts";
import transparentPng from "../../constants/transparentPng";
import { charLayer } from "../elements";
import { viewportState } from "../state";
import { getSpineController, existingSpineController } from "./index";
import { SpineInfo, SpineState } from "./types";

/**
 * Applies one emote phase to the main (non-pair) character slot for a spine
 * character. The emote itself (preanim intro -> loop) starts once in
 * setupSpineCharacterSlot; here the phases only toggle the talking animation.
 * Pair characters always use sprites.
 */
export function applySpineEmote(state: SpineState, pair: boolean, _side: Side): void {
  const chatmsg = viewportState.chatmsg;
  if (pair || !chatmsg?.modelSpine) return;
  // preanim is part of the emote start (setupSpineCharacterSlot); ignore here.
  if (state === "preanim") return;
  getSpineController().then((controller) => controller?.setTalking(state === "talking"));
}

/**
 * Places and shows the spine character in the active slot (blanking the
 * slot's sprite), or tears the canvas down when the speaker isn't one.
 * Called once per message from setScene before its timeline starts.
 */
export function setupSpineCharacterSlot(side: Side, modelSpine: SpineInfo | null | undefined): void {
  if (!modelSpine) {
    // Only tear down if the runtime already exists — a plain 2D message
    // must never trigger the PIXI import.
    existingSpineController()?.hide();
    return;
  }
  getSpineController().then(async (controller) => {
    if (!controller) return;
    // The Position pad offsets arrive per message. The canvas is decoupled
    // from the moved slot, so the offset becomes a render pan instead of a
    // canvas move (which would slice the rig at the canvas edge).
    controller.setOffset(viewportState.chatmsg?.offset);
    const { container, img } = charLayer(side);
    // Blank the sprite so it doesn't show behind the skeleton.
    img.src = transparentPng;
    controller.place(container);
    // show() must finish before playEmote so the loop lands on the new skeleton.
    await controller.show(modelSpine);
    controller.playEmote(modelSpine);
  });
}
