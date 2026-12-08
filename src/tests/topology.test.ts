import { beforeEach, describe, expect, test } from "bun:test";
import { resetSessionState, state } from "../core/state";
import { applyTopology, registerTopologyCodec, type Topology } from "../topology";

const hub = "🌍[H3] Corner ▸ double-click to see its rooms";

beforeEach(() => {
  resetSessionState();
  registerTopologyCodec();
});

describe("TP topology extension", () => {
  test("replaces the authoritative areas, view and hub membership", () => {
    state.pendingHubExpand = 3;
    applyTopology({
      $header: "TP",
      areas: ["Lobby", "Root", "Extra", "RP Room"],
      view: ["Lobby", hub, "Extra"],
      hubs: [{ id: 3, name: "Corner", entry: hub, rooms: ["Root", "RP Room"] }],
    });

    expect(state.masterAreas.map((area) => area.name)).toEqual([
      "Lobby",
      "Root",
      "Extra",
      "RP Room",
    ]);
    expect(state.areaView).toEqual(["Lobby", hub, "Extra"]);
    expect(state.learnedHubRooms).toEqual({ 3: ["Root", "RP Room"] });
    expect(state.topologyReady).toBe(true);
    expect(state.pendingHubExpand).toBeNull();
  });

  test("an empty view falls back to the global area list", () => {
    applyTopology({
      $header: "TP",
      areas: ["Lobby", "Court"],
      view: [],
      hubs: [],
    });
    expect(state.areaView).toEqual(["Lobby", "Court"]);
    expect(state.learnedHubRooms).toEqual({});
  });

  test("malformed topology is ignored", () => {
    applyTopology({ $header: "TP", areas: null, view: [], hubs: [] } as unknown as Topology);
    expect(state.topologyReady).toBe(false);
    expect(state.masterAreas).toEqual([]);
  });

  test("malformed hubs are skipped without discarding the topology", () => {
    applyTopology({
      $header: "TP",
      areas: ["Lobby"],
      view: ["Lobby"],
      hubs: [
        { id: 1, name: "Bad", entry: "Bad", rooms: "not-an-array" },
        { id: 2, name: "Good", entry: "Good", rooms: ["Room"] },
      ] as unknown as Topology["hubs"],
    });
    expect(state.topologyReady).toBe(true);
    expect(state.learnedHubRooms).toEqual({ 2: ["Room"] });
  });
});
