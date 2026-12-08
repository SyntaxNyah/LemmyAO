import { describe, expect, test } from "bun:test";
import {
  buildAreaTree,
  areaNameAt,
  parseHubEntry,
  isHubEntry,
  HUB_BACK_ENTRY,
} from "../core/areaTree";
import type { Area, Player } from "../core/state";

const area = (name: string): Area => ({
  name,
  players: 0,
  status: "IDLE",
  caseManager: "",
  lock: "FREE",
});

const player = (id: number, areaIndex: number): Player => ({
  id,
  name: `ooc-${id}`,
  charName: "",
  showName: "",
  charId: -1,
  area: areaIndex,
  ipid: "",
});

const hubEntry = (id: number, name: string) =>
  `🌍[H${id}] ${name} ▸ double-click to see its rooms`;

describe("hub entries", () => {
  test("parses the id and display name", () => {
    expect(parseHubEntry(hubEntry(3, "Corner Hub"))).toEqual({
      id: 3,
      name: "Corner Hub",
      entry: hubEntry(3, "Corner Hub"),
    });
    expect(isHubEntry(hubEntry(1, "Hub"))).toBe(true);
    expect(isHubEntry("Lobby")).toBe(false);
    expect(isHubEntry(HUB_BACK_ENTRY)).toBe(false);
  });

  test("rejects malformed ids", () => {
    expect(parseHubEntry("🌍[Hx] Broken ▸ double-click to see its rooms")).toBeNull();
    expect(parseHubEntry("🌍[H] No id ▸ double-click to see its rooms")).toBeNull();
  });
});

describe("buildAreaTree", () => {
  test("stays flat on a server without hubs", () => {
    const master = [area("Lobby"), area("Court")];
    const tree = buildAreaTree({
      master,
      view: master.map((item) => item.name),
      current: master,
      players: [player(1, 0), player(2, 1)],
    });
    expect(tree.map((node) => node.kind)).toEqual(["area", "area"]);
    const first = tree[0];
    expect(first.kind === "area" && first.players.map((p) => p.id)).toEqual([1]);
  });

  test("nests a single hub's rooms and maps players by global index", () => {
    const master = [area("Lobby"), area("Hub Root"), area("RP Room"), area("Court")];
    const view = ["Lobby", hubEntry(3, "Corner"), "Court"];
    const tree = buildAreaTree({
      master,
      view,
      current: [area("Lobby"), area("Hub Root"), area("RP Room"), area("Court")],
      players: [player(10, 1), player(11, 2), player(12, 3)],
    });

    expect(tree.map((node) => node.kind)).toEqual(["area", "hub", "area"]);
    const hub = tree[1];
    if (hub.kind !== "hub") throw new Error("expected a hub node");
    expect(hub.hub.name).toBe("Corner");
    expect(hub.rooms.map((room) => room.area.name)).toEqual(["Hub Root", "RP Room"]);
    expect(hub.indexes).toEqual([1, 2]);
    expect(hub.players.map((p) => p.id)).toEqual([10, 11]);

    const court = tree[2];
    if (court.kind !== "area") throw new Error("expected the court leaf");
    expect(court.index).toBe(3);
    expect(court.players.map((p) => p.id)).toEqual([12]);
  });

  test("leaves adjacent unlearned hubs empty rather than guessing room boundaries", () => {
    const master = [
      area("Lobby"),
      area("H1 Root"),
      area("H1 Room"),
      area("H2 Root"),
      area("H2 Room"),
      area("Court"),
    ];
    const view = ["Lobby", hubEntry(1, "One"), hubEntry(2, "Two"), "Court"];
    const tree = buildAreaTree({ master, view, current: master, players: [] });

    const one = tree[1];
    const two = tree[2];
    if (one.kind !== "hub" || two.kind !== "hub") throw new Error("expected two hubs");
    expect(one.rooms).toEqual([]);
    expect(two.rooms).toEqual([]);
    const court = tree[3];
    expect(court.kind === "area" && court.index).toBe(5);
  });

  test("learned rooms disambiguate adjacent hubs", () => {
    const master = [
      area("Lobby"),
      area("H1 Root"),
      area("H1 Room"),
      area("H2 Root"),
      area("H2 Room"),
      area("Court"),
    ];
    const view = ["Lobby", hubEntry(1, "One"), hubEntry(2, "Two"), "Court"];
    const tree = buildAreaTree({
      master,
      view,
      current: master,
      players: [player(1, 1), player(2, 2), player(3, 3), player(4, 4)],
      learned: { 1: ["H1 Root", "H1 Room"], 2: ["H2 Root", "H2 Room"] },
    });

    const one = tree[1];
    const two = tree[2];
    if (one.kind !== "hub" || two.kind !== "hub") throw new Error("expected two hubs");
    expect(one.rooms.map((room) => room.area.name)).toEqual(["H1 Root", "H1 Room"]);
    expect(two.rooms.map((room) => room.area.name)).toEqual(["H2 Root", "H2 Room"]);
    expect(one.players.map((p) => p.id)).toEqual([1, 2]);
    expect(two.players.map((p) => p.id)).toEqual([3, 4]);
  });

  test("exact TP membership handles non-contiguous global rooms", () => {
    const master = [area("Lobby"), area("Root"), area("Extra"), area("RP Room")];
    const view = ["Lobby", hubEntry(3, "Corner"), "Extra"];
    const tree = buildAreaTree({
      master,
      view,
      current: master,
      players: [player(1, 1), player(2, 2), player(3, 3)],
      exactHubs: { 3: ["Root", "RP Room"] },
    });

    expect(tree.map((node) => node.kind)).toEqual(["area", "hub", "area"]);
    const hub = tree[1];
    if (hub.kind !== "hub") throw new Error("expected a hub");
    expect(hub.rooms.map((room) => [room.area.name, room.index])).toEqual([
      ["Root", 1],
      ["RP Room", 3],
    ]);
    expect(hub.players.map((p) => p.id)).toEqual([1, 3]);

    // Extra sits between the hub's rooms globally; it must still map to index
    // 2 and keep its player rather than being swallowed by the hub.
    const extra = tree[2];
    if (extra.kind !== "area") throw new Error("expected Extra");
    expect(extra.index).toBe(2);
    expect(extra.players.map((p) => p.id)).toEqual([2]);
  });

  test("works without an SM master, leaving rooms to be learned", () => {
    const tree = buildAreaTree({
      master: [],
      view: [hubEntry(4, "Solo")],
      current: [],
      players: [],
    });
    const hub = tree[0];
    if (hub.kind !== "hub") throw new Error("expected a hub");
    expect(hub.rooms).toEqual([]);
    expect(hub.indexes).toEqual([]);
  });
});

describe("areaNameAt", () => {
  test("prefers the global master list", () => {
    expect(areaNameAt(1, [area("Lobby"), area("Room")], [area("Lobby")])).toBe("Room");
    expect(areaNameAt(1, [], [area("Lobby"), area("Fallback")])).toBe("Fallback");
  });
});
