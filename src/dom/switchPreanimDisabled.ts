/**
 * "Disable preanimations" setting.
 *
 * Some characters ship emotes with a preanimation. Picking such an emote
 * auto-checks the per-message Preanimation box (see pickEmotion.ts), which
 * players who never want preanims had to untick after every emote switch.
 * This setting persists their choice: while enabled, pickEmotion leaves the
 * box unticked and onICEnter ignores it entirely.
 */

const KEY_DISABLED = "preanimDisabled";
const SETTINGS_CHECKBOX_ID = "client_disablepreanim";
const SEND_CHECKBOX_ID = "sendpreanim";

const checkbox = (id: string) =>
  document.getElementById(id) as HTMLInputElement | null;

/** Preanimations play by default; only an explicit "true" disables them. */
export function isPreanimDisabled(): boolean {
  return localStorage.getItem(KEY_DISABLED) === "true";
}

/** Mirrors the setting onto the per-message Preanimation checkbox. */
function applyPreanimDisabled() {
  const disabled = isPreanimDisabled();
  const send = checkbox(SEND_CHECKBOX_ID);
  if (!send) return;
  send.disabled = disabled;
  if (disabled) send.checked = false;
}

/** Triggered by the "Disable preanimations" checkbox. */
export function switchPreanimDisabled() {
  const toggle = checkbox(SETTINGS_CHECKBOX_ID);
  localStorage.setItem(KEY_DISABLED, toggle?.checked ? "true" : "false");
  applyPreanimDisabled();
}

/** Restores the checkbox and its effect. Called on load and on reset. */
export function restorePreanimDisabled() {
  const toggle = checkbox(SETTINGS_CHECKBOX_ID);
  if (toggle) toggle.checked = isPreanimDisabled();
  applyPreanimDisabled();
}
