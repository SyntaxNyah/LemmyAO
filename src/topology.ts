import { registerPacket, type FantaForm, type JsonForm } from "aolib-ts";
import { emptyArea } from "./core/areaTree";
import { state } from "./core/state";

/**
 * Topology extension (TP) — one of Nyathena's JSON-only custom packets (with
 * PI; GP is a spec packet since aolib 2.7.0). It is an authoritative area/hub
 * snapshot:
 *
 *   - areas: full global area list, including rooms hidden inside hubs
 *   - view:  the collapsed root FA view (hub expander entries included)
 *   - hubs:  exact hub membership, root-first
 *
 * It is deliberately outside the aolib/AO spec and only sent to JSON clients.
 * FantaCode AO2 clients never see it and keep the normal SM/FA flow.
 */
export interface TopologyHub {
  id: number;
  name: string;
  entry: string;
  rooms: string[];
}

export interface Topology {
  $header: "TP";
  areas: string[];
  view: string[];
  hubs: TopologyHub[];
}

const jsonForm: JsonForm = {
  encode: (p) => JSON.stringify(p),
  decode: (raw) => JSON.parse(raw) as Record<string, unknown>,
};

const tpFanta: FantaForm = {
  encode: () => [],
  decode: () => ({}),
};

/** Registers TP once at startup; safe to call alongside the other codecs. */
export function registerTopologyCodec(): void {
  registerPacket("TP", { fanta: tpFanta, json: jsonForm });
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/**
 * Replaces the tree's topology state with the server's snapshot. This is
 * authoritative: existing SM/FA inference is skipped while topologyReady is
 * true, so room additions and non-contiguous hub rooms are reproduced exactly.
 */
export function applyTopology(packet: Topology): void {
  if (!packet || !isStringArray(packet.areas) || !isStringArray(packet.view)) return;

  const learned: Record<number, string[]> = {};
  const hubs = Array.isArray(packet.hubs) ? packet.hubs : [];
  for (const hub of hubs) {
    if (!hub || !Number.isInteger(hub.id) || !isStringArray(hub.rooms)) continue;
    learned[hub.id] = [...hub.rooms];
  }

  state.masterAreas = packet.areas.map(emptyArea);
  state.areaView = packet.view.length ? [...packet.view] : [...packet.areas];
  state.learnedHubRooms = learned;
  state.topologyReady = true;
  state.pendingHubExpand = null;
}
