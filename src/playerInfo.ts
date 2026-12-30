import { registerPacket, type FantaForm, type JsonForm } from "aolib-ts";
import { state } from "./core/state";

/**
 * Player info extension (PI) — one of Nyathena's JSON-only custom packets
 * (with TP; GP moved into the aolib spec in 2.7.0). It carries one player's
 * UID/IPID pair to moderators that hold BAN_INFO. The header is deliberately
 * not part of the aolib spec; the server and this client register it through
 * the custom-packet extension point.
 *
 * JSON clients get PI; FantaCode clients (desktop AO2) keep the standard PU
 * `ipid` data type (wire value 4), handled by the core PU handler.
 */
export interface PlayerInfo {
  $header: "PI";
  uid: number;
  ipid: string;
}

const jsonForm: JsonForm = {
  encode: (p) => JSON.stringify(p),
  decode: (raw) => JSON.parse(raw) as Record<string, unknown>,
};

// PI is JSON-only in practice; the Fanta form is a never-used no-op so the
// custom registry accepts both wire shapes, matching groupPair.ts.
const piFanta: FantaForm = {
  encode: () => [],
  decode: () => ({}),
};

/** Registers PI once at startup; safe to call alongside the other codecs. */
export function registerPlayerInfoCodec(): void {
  registerPacket("PI", { fanta: piFanta, json: jsonForm });
}

/**
 * Applies a PI update to the live roster. Only moderators receive these
 * packets, but the handler still validates the payload: the wire is external
 * input, and a malformed uid must never create or mutate an arbitrary player.
 */
export function applyPlayerInfo(packet: PlayerInfo): void {
  if (!packet || typeof packet.ipid !== "string") return;
  if (typeof packet.uid !== "number" && typeof packet.uid !== "string") return;
  const uid = Number(packet.uid);
  if (!Number.isInteger(uid) || uid < 0) return;
  const player = state.players[uid];
  if (!player) return;
  player.ipid = packet.ipid;
}
