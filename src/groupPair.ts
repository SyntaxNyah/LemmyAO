import type { packets } from "aolib-ts";

/**
 * Group pairing (GP) — Nyathena's JSON-only snapshots for unbounded multi-pair
 * groups, part of the aolib spec since 2.7.0. The server sends a `GP` roster
 * snapshot on every change; the client just replaces its group state
 * (idempotent). Members are ordered front→back, speaker included, so list
 * position is the z-order.
 */

export type GP = packets.GP;
export type GPMember = packets.GP["members"][number];

// The current group roster. null when not in a renderable group (< 2 members).
export let groupPair: GP | null = null;

type GroupPairListener = () => void;
const groupPairListeners: GroupPairListener[] = [];

// onGroupPairChange registers a callback fired whenever the roster changes.
export function onGroupPairChange(fn: GroupPairListener): void {
  groupPairListeners.push(fn);
}

export function setGroupPair(gp: GP | null): void {
  groupPair = gp;
  for (const fn of groupPairListeners) fn();
}

// applyGroupPair handles a GP roster snapshot: replace the group state. The
// spec packet is schema-validated by aolib before it reaches this handler.
export function applyGroupPair(packet: GP): void {
  setGroupPair(packet.members.length >= 2 ? packet : null);
}
