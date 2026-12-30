import { effect, reactive, watch } from "@vue/reactivity";
import {
  EmoteModifier,
  Flip,
  PenaltyBar,
  ShoutModifier,
  Side,
  TextColor,
  msToTicks,
  type DeskModifier,
  type RTAnimation,
} from "aolib-ts";
import { currentConnection } from "./connection";
import { ownFolderName, state } from "./state";
import { on } from "./events";
import { logNotice } from "./log";
import { settings, setSetting } from "./settings";
import { ICQueue } from "./icQueue";
import { splitICMessage } from "./messageSplit";

/** One emote from the character's char.ini, as sent in MS. */
export interface EmoteSpec {
  preanim: string;
  anim: string;
  modifier: EmoteModifier;
  deskModifier: DeskModifier;
  sfx: string;
  sfxDelay: number;
}

/** Everything the next IC message is built from. The UI edits it in place. */
export interface ICDraft {
  message: string;
  emote: EmoteSpec | null;
  /** Position to speak from; the UI fills in the character's default. */
  side: Side;
  showname: string;
  shout: ShoutModifier;
  color: TextColor;
  /** Evidence index to present, or -1. */
  evidence: number;
  flip: boolean;
  flash: boolean;
  screenshake: boolean;
  sendPreanim: boolean;
  sendSfx: boolean;
  nonInterrupting: boolean;
  loopSfx: boolean;
  additive: boolean;
  effect: { name: string; folder: string; sound: string };
  pair: { charId: number; order: number; offset: { x: number; y: number } };
}

const emptyDraft = (): ICDraft => ({
  message: "",
  emote: null,
  side: Side.wit,
  showname: "",
  shout: ShoutModifier.none,
  color: TextColor.white,
  evidence: -1,
  flip: false,
  flash: false,
  screenshake: false,
  sendPreanim: false,
  sendSfx: false,
  nonInterrupting: false,
  loopSfx: false,
  additive: false,
  effect: { name: "", folder: "", sound: "" },
  pair: { charId: -1, order: 0, offset: { x: 0, y: 0 } },
});

export const draft: ICDraft = reactive(emptyDraft());

// Disarm presented evidence once the list it was picked from no longer holds
// that item: it was deleted, the area changed, or the session reconnected.
// Left armed, the stale index would ride out on the next message as an
// evidence id the server rejects, dropping the whole message. The reactivity
// watch runs synchronously, so the disarm lands with the list update.
watch(
  () => state.evidence,
  (list) => {
    if (draft.evidence >= list.length) draft.evidence = -1;
  },
);

/** Clears the per-message parts of the draft (text, shout, effects, presented evidence), keeping pose and pairing. */
export function resetDraftAfterSend() {
  draft.message = "";
  draft.evidence = -1;
  draft.shout = ShoutModifier.none;
  draft.flash = false;
  draft.screenshake = false;
  draft.sendPreanim = false;
  draft.sendSfx = false;
}

on("icMessage", (p) => {
  if (p.char_id === state.self.charId && p.char_id >= 0) resetDraftAfterSend();
});

function server() {
  const conn = currentConnection();
  if (!conn) throw new Error("not connected");
  return conn.server.send;
}

type ICPacket = Parameters<ReturnType<typeof server>["MS"]>[0];
const icQueue = new ICQueue<ICPacket>((packet) => server().MS(packet));
on("closed", () => icQueue.clear());

/** The emote modifier to send: the preanim checkbox flips only the plain no-preanim/preanim pair. */
function emoteModifier(emote: EmoteSpec, sendPreanim: boolean): EmoteModifier {
  if (sendPreanim && emote.modifier === EmoteModifier.no_preanim) return EmoteModifier.preanim;
  if (!sendPreanim && emote.modifier === EmoteModifier.preanim) return EmoteModifier.no_preanim;
  return emote.modifier;
}

/** Sends the draft as an IC message. Returns false if there is nothing to send with. */
export function sendIC(): boolean {
  const characterName = ownFolderName();
  const { emote } = draft;
  if (!characterName || !emote) return false;

  const parts = settings.splitMessages
    ? splitICMessage(draft.message, settings.messageSplitLimit)
    : [draft.message];
  const packets: ICPacket[] = parts.map((message, index) => {
    const first = index === 0;
    return {
      desk_modifier: emote.deskModifier,
      preanim: emote.preanim,
      character: characterName,
      emote: emote.anim,
      message,
      side: draft.side,
      // Servers reject an empty sfx slot; "0" means none.
      sfx_name: (first && draft.sendSfx && emote.sfx) || "0",
      emote_modifier: emoteModifier(emote, first && draft.sendPreanim && !settings.disablePreanim),
      char_id: state.self.charId,
      // The wire carries 40 ms ticks.
      sfx_delay: first && draft.sendSfx ? msToTicks(emote.sfxDelay) : 0,
      shout_modifier: first ? draft.shout : ShoutModifier.none,
      evidence_id: first ? draft.evidence + 1 : 0,
      flip: draft.flip ? Flip.horizontal : Flip.none,
      realization: first && draft.flash,
      text_color: draft.color,
      showname: draft.showname,
      paired_charid: draft.pair.charId,
      paired_order: draft.pair.order,
      offset: { ...draft.pair.offset },
      noninterrupting_preanim: first && draft.nonInterrupting,
      sfx_looping: first && draft.loopSfx,
      screenshake: first && draft.screenshake,
      frames_shake: "-",
      frames_realization: "-",
      frames_sfx: "-",
      additive: first && draft.additive,
      effect: first ? { ...draft.effect } : { name: "", folder: "", sound: "" },
    };
  });

  // One part sends immediately. Follow-ups are spaced by the configured delay
  // so a long message reads as a sequence instead of a burst.
  icQueue.enqueue(packets, settings.messageSplitDelay * 1000);
  return true;
}

/**
 * The name OOC messages go out under: a custom OOC name, else the same as in
 * IC (the showname, else the character's). Spectators get a guest name, picked once.
 */
export function oocName() {
  const custom = settings.customOocName.trim();
  if (custom) return custom;
  const own = settings.showname.trim() || state.self.character?.showname || state.characters[state.self.charId]?.name;
  if (own) return own;
  if (!settings.oocName) setSetting("oocName", `web${Math.floor(Math.random() * 900 + 100)}`);
  return settings.oocName;
}

/** Sends an OOC message (or server command). */
export function sendOOC(message: string) {
  server().CT({ name: oocName(), message });
}

/** Asks to play as a character; -1 spectates. */
export function pickCharacter(charId: number, password = "none") {
  // Some servers reject an empty password, hence the sentinel.
  server().CC({ player_id: state.server.playerId, char_id: charId, char_password: password });
}

export function changeArea(index: number) {
  const area = state.areas[index];
  if (!area) return;
  server().MC({ name: area.name, char_id: state.self.charId });
  // With a player list, wait for the server to report the move (it may refuse); without one, assume it worked.
  if (state.players[state.server.playerId]) return;
  state.self.areaId = index;
  logNotice(`Moved to ${area.name}`);
}

/**
 * Moves by area name. The Areas tree indexes rooms against the SM master,
 * which the per-client FA view can temporarily hide, so an index is not a
 * reliable way to address a hub room.
 */
export function changeAreaByName(name: string) {
  if (!name) return;
  server().MC({ name, char_id: state.self.charId });
  // With a player list, wait for the server to report the move (it may refuse); without one, assume it worked.
  if (state.players[state.server.playerId]) return;
  const masterIndex = state.masterAreas.findIndex((area) => area.name === name);
  const viewIndex = state.areas.findIndex((area) => area.name === name);
  const index = masterIndex >= 0 ? masterIndex : viewIndex;
  if (index >= 0) state.self.areaId = index;
  logNotice(`Moved to ${name}`);
}

export function playMusic(track: string) {
  server().MC({ name: track, char_id: state.self.charId });
}

/** Asks the server to change the area's background. */
export function changeBackground(name: string) {
  sendOOC(`/bg ${name}`);
}

export function callMod(reason: string) {
  server().ZZ({ reason });
}

export interface EvidenceInput {
  name: string;
  description: string;
  image: string;
}

export function addEvidence(evidence: EvidenceInput) {
  server().PE({ ...evidence });
}

export function editEvidence(id: number, evidence: EvidenceInput) {
  server().EE({ id, ...evidence });
}

export function deleteEvidence(id: number) {
  server().DE({ id });
}

export function playTestimony(animation: RTAnimation) {
  server().RT({ animation });
}

/** Moves a health bar by `delta`, clamped to the 0..10 the server accepts. */
export function changeHealth(bar: PenaltyBar, delta: number) {
  const key = bar === PenaltyBar.defense ? "defense" : "prosecution";
  const value = Math.min(10, Math.max(0, state.court.hp[key] + delta));
  server().HP({ bar, value });
}

/**
 * Pairs with a player: asks the server (/pair) and, since not every server
 * knows the command, also puts their character on our next message.
 */
export function pairWith(playerId: number) {
  sendOOC(`/pair ${playerId}`);
  const charId = state.players[playerId]?.charId ?? -1;
  if (charId >= 0) draft.pair.charId = charId;
}

export function unpair() {
  sendOOC("/unpair");
  draft.pair.charId = -1;
}

// Stop pairing once nobody plays that character: they left, switched, or we reconnected.
effect(() => {
  const { charId } = draft.pair;
  if (charId >= 0 && !Object.values(state.players).some((p) => p.charId === charId)) draft.pair.charId = -1;
});

/** Kicks when `minutes` is 0, bans otherwise. */
export function removePlayer(playerId: number, reason: string, minutes = 0) {
  server().MA({ player_id: playerId, duration_minutes: minutes, reason });
}

export function setMuted(charId: number, muted: boolean) {
  const list = state.self.muted;
  const i = list.indexOf(charId);
  if (muted && i < 0) list.push(charId);
  if (!muted && i >= 0) list.splice(i, 1);
}
