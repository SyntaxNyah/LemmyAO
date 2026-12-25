import { watch } from "vue";
import { Side } from "aolib-ts";
import { draft } from "../../core/commands";
import { state } from "../../core/state";
import { charLayer } from "../../viewport/elements";
import { viewportState } from "../../viewport/state";

const baseLeft = (side: Side): number => (side === Side.wit ? 200 : side === Side.pro ? 400 : 0);

/**
 * Keeps the viewport's own character on the draft offset, so a WYSIWYG preview
 * drag is visible immediately instead of snapping back to the last sent
 * message. Other speakers are never touched; the next message from this client
 * still carries the authoritative values to everyone.
 */
export function applyLocalCharacterPreview(): void {
  const message = viewportState.chatmsg;
  if (!message || state.self.charId < 0 || message.char_id !== state.self.charId) return;
  const offset = draft.pair.offset;
  // The viewport may not be mounted yet when a draft changes during startup.
  let container: HTMLElement;
  try {
    ({ container } = charLayer(message.side));
  } catch {
    return;
  }
  // Sprites and MMD move their whole slot, exactly like setScene does.
  container.style.left = `${baseLeft(message.side) + offset.x}%`;
  container.style.top = `${offset.y}%`;
}

let installed = false;

/** Starts watching the draft transforms; call once from the client entry point. */
export function installLocalCharacterPreview(): void {
  if (installed) return;
  installed = true;
  watch(
    () => [draft.pair.offset.x, draft.pair.offset.y] as const,
    () => applyLocalCharacterPreview(),
    { flush: "post" },
  );
}
