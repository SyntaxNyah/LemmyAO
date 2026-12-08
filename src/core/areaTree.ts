import type { Area, Player } from "./state";

/**
 * Nyathena hub area-list contract (server-side expansion):
 *
 *   - A multi-room hub is one collapsed entry:
 *       🌍[H3] Corner Hub ▸ double-click to see its rooms
 *   - Clicking it makes the server send a temporary FA list:
 *       ◀ Back to the area list, <room>, <room>, ...
 *   - The initial SM carries the full global area list, including the rooms,
 *     and player area IDs are indexes into that global list. The FA view is
 *     only a per-client presentation, so the tree is rebuilt from SM + the
 *     collapsed FA view instead of trusting the current FA indexes.
 *
 * This module does not add anything to the AO spec; it only parses the
 * Nyathena hub presentation on top of the existing FA/SM packets.
 */

export const HUB_ENTRY_PREFIX = "🌍[H";
export const HUB_BACK_ENTRY = "◀ Back to the area list";
const HUB_ENTRY_SUFFIX = " ▸ double-click to see its rooms";
const HUB_ENTRY_MARKER = " ▸";

export interface HubEntry {
  /** Server-assigned hub id from the collapsed entry. */
  id: number;
  /** Display name without the globe/ID/suffix decorations. */
  name: string;
  /** The exact collapsed entry, used for an MC browse request. */
  entry: string;
}

export function parseHubEntry(value: string): HubEntry | null {
  if (typeof value !== "string" || !value.startsWith(HUB_ENTRY_PREFIX)) return null;
  const rest = value.slice(HUB_ENTRY_PREFIX.length);
  const close = rest.indexOf("]");
  if (close <= 0) return null;
  const id = Number(rest.slice(0, close));
  if (!Number.isInteger(id)) return null;
  const rawName = rest.slice(close + 1).trimStart();
  const suffixAt = rawName.endsWith(HUB_ENTRY_SUFFIX)
    ? rawName.length - HUB_ENTRY_SUFFIX.length
    : rawName.indexOf(HUB_ENTRY_MARKER);
  const name = (suffixAt >= 0 ? rawName.slice(0, suffixAt) : rawName).trim();
  return { id, name: name || `Hub ${id}`, entry: value };
}

export const isHubEntry = (value: string) => parseHubEntry(value) !== null;
export const isHubBackEntry = (value: string) => value === HUB_BACK_ENTRY;

export interface AreaLeaf {
  kind: "area";
  key: string;
  area: Area;
  /** Index into the server's global area list, or -1 when unknown. */
  index: number;
  players: Player[];
}

export interface AreaHub {
  kind: "hub";
  key: string;
  hub: HubEntry;
  rooms: AreaLeaf[];
  /** Room indexes, used for the "you are here" check and auto-expansion. */
  indexes: number[];
  players: Player[];
}

export type AreaNode = AreaLeaf | AreaHub;

export interface AreaTreeInput {
  /** Full global list from SM/EM (hub rooms included). */
  master: Area[];
  /** Last collapsed/non-browse FA view; hub expanders included. */
  view: string[];
  /** Current FA list, used as a fallback when SM was not available. */
  current: Area[];
  players: Player[];
  /** Hub rooms learned through a browse request, keyed by hub id. */
  learned?: Record<number, string[]>;
  /**
   * Exact hub membership from a TP snapshot. When present, rooms are located
   * by name anywhere in the master list instead of being inferred from
   * adjacency (hub rooms are not guaranteed to be contiguous globally).
   */
  exactHubs?: Record<number, string[]>;
}

/** An area with no ARUP data yet, used for topology-only lists. */
export const emptyArea = (name: string): Area => ({
  name,
  players: 0,
  status: "IDLE",
  caseManager: "",
  lock: "FREE",
});

const leaf = (area: Area, index: number, players: Player[]): AreaLeaf => ({
  kind: "area",
  key: index >= 0 ? `area:${index}:${area.name}` : `area:?:${area.name}`,
  area,
  index,
  players,
});

/**
 * Builds the Areas panel tree.
 *
 * A hub's rooms are recovered by walking the global master list in step with
 * the collapsed view. When several hubs sit next to each other the boundary
 * between their rooms is not inferable from names alone, so those hubs stay
 * collapsed until the client learns their rooms through a browse request
 * (`learned`). This deliberately leaves rooms empty rather than guessing and
 * putting players under the wrong hub.
 */
export function buildAreaTree(input: AreaTreeInput): AreaNode[] {
  // SM should never contain hub expanders, but if a fallback FA was captured
  // as master, drop the presentation-only entries so they cannot become fake
  // rooms.
  const master = input.master.filter((area) => !isHubEntry(area.name) && !isHubBackEntry(area.name));
  const { view, players, learned = {}, exactHubs } = input;
  // A browse FA can be the only list available on a server that did not send
  // SM; keep the back control out of the tree.
  const current = input.current.filter((area) => !isHubBackEntry(area.name));
  const byIndex = new Map<number, Player[]>();
  for (const player of players) {
    const list = byIndex.get(player.area);
    if (list) list.push(player);
    else byIndex.set(player.area, [player]);
  }
  for (const list of byIndex.values()) list.sort((a, b) => a.id - b.id);

  const names = view.length ? view : current.map((area) => area.name);
  const hasHubs = names.some(isHubEntry);

  // TP gives exact membership. Hub rooms are not guaranteed to be contiguous
  // in the global area list, so locate every room by name rather than using
  // the adjacency walk below.
  if (exactHubs) {
    const indexByName = new Map(master.map((area, index) => [area.name, index]));
    const exactLeaf = (name: string): AreaLeaf => {
      const index = indexByName.get(name);
      // Prefer the live FA object for status/CM/lock; TP only supplies names.
      const live = current.find((area) => area.name === name);
      const area = live ?? (index !== undefined ? master[index] : emptyArea(name));
      return leaf(area, index ?? -1, index === undefined ? [] : (byIndex.get(index) ?? []));
    };
    const nodes: AreaNode[] = [];
    for (const name of names) {
      const hub = parseHubEntry(name);
      if (!hub) {
        nodes.push(exactLeaf(name));
        continue;
      }
      const rooms = (exactHubs[hub.id] ?? []).map(exactLeaf);
      nodes.push({
        kind: "hub",
        key: `hub:${hub.id}`,
        hub,
        rooms,
        indexes: rooms.map((room) => room.index).filter((index) => index >= 0),
        players: rooms.flatMap((room) => room.players),
      });
    }
    return nodes;
  }

  if (!hasHubs) {
    // Flat server: use the live FA list so renames and area changes show up.
    const source = current.length ? current : master;
    return source.map((area, index) => leaf(area, index, byIndex.get(index) ?? []));
  }

  const makeRooms = (start: number, end: number): AreaLeaf[] => {
    const rooms: AreaLeaf[] = [];
    for (let i = start; i < end && i < master.length; i++) {
      rooms.push(leaf(master[i], i, byIndex.get(i) ?? []));
    }
    return rooms;
  };

  const nodes: AreaNode[] = [];
  let cursor = 0;
  // True while a run of adjacent, unlearned hubs makes room boundaries
  // ambiguous. No hub in the run claims rooms; a normal anchor releases it.
  let ambiguous = false;

  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const hub = parseHubEntry(name);

    if (hub) {
      const known = learned[hub.id];
      let rooms: AreaLeaf[] = [];

      if (known) {
        const start = cursor;
        for (const roomName of known) {
          const found = master.findIndex((area, index) => index >= cursor && area.name === roomName);
          if (found < 0) continue;
          rooms.push(leaf(master[found], found, byIndex.get(found) ?? []));
          cursor = found + 1;
        }
        if (!rooms.length) cursor = start;
        ambiguous = false;
      } else if (!ambiguous) {
        const nextEntry = names[i + 1];
        if (nextEntry !== undefined && isHubEntry(nextEntry)) {
          // The next entry is another hub: the boundary between their rooms
          // is not inferable from collapsed names alone.
          ambiguous = true;
        } else if (nextEntry === undefined) {
          rooms = makeRooms(cursor, master.length);
          cursor = master.length;
        } else {
          const found = master.findIndex((area, index) => index >= cursor && area.name === nextEntry);
          if (found >= 0) {
            rooms = makeRooms(cursor, found);
            cursor = found;
          } else {
            // The anchor is missing from the master list; do not swallow the
            // rest of the areas into this hub.
            ambiguous = true;
          }
        }
      }

      const indexes = rooms.map((room) => room.index).filter((index) => index >= 0);
      nodes.push({
        kind: "hub",
        key: `hub:${hub.id}`,
        hub,
        rooms,
        indexes,
        players: rooms.flatMap((room) => room.players),
      });
      continue;
    }


    if (ambiguous) {
      // Jump to the anchor without consuming anything; the hubs in the run
      // stay empty until their rooms are learned.
      const anchor = master.findIndex((area, index) => index >= cursor && area.name === name);
      if (anchor >= 0) cursor = anchor;
      ambiguous = false;
    }

    const found = master.findIndex((area, index) => index >= cursor && area.name === name);
    if (found >= 0) {
      nodes.push(leaf(master[found], found, byIndex.get(found) ?? []));
      cursor = found + 1;
    } else {
      const fallback = current.find((area) => area.name === name) ?? {
        name,
        players: 0,
        status: "IDLE",
        caseManager: "",
        lock: "FREE",
      };
      nodes.push(leaf(fallback, -1, []));
    }
  }

  return nodes;
}

/** Resolves a player's area name against the global list first. */
export function areaNameAt(index: number, master: Area[], current: Area[]): string {
  return (master[index] ?? current[index])?.name ?? `Area ${index}`;
}

