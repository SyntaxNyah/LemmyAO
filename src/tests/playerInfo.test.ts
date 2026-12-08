import { beforeEach, describe, expect, test } from "bun:test";
import { resetSessionState, state } from "../core/state";
import { applyPlayerInfo, registerPlayerInfoCodec } from "../playerInfo";

const addPlayer = (uid: number) => {
  state.players[uid] = {
    id: uid,
    name: "ooc",
    charName: "",
    showName: "",
    charId: -1,
    area: 0,
    ipid: "",
  };
};

beforeEach(() => {
  resetSessionState();
  registerPlayerInfoCodec();
});

describe("PI player info extension", () => {
  test("stores the IPID on the matching player", () => {
    addPlayer(7);
    applyPlayerInfo({ $header: "PI", uid: 7, ipid: "ipid-abc" });
    expect(state.players[7].ipid).toBe("ipid-abc");
  });

  test("ignores unknown players and malformed payloads", () => {
    addPlayer(7);
    applyPlayerInfo({ $header: "PI", uid: 8, ipid: "other" });
    applyPlayerInfo({ $header: "PI", uid: 7, ipid: 42 as unknown as string });
    applyPlayerInfo({ $header: "PI", uid: 7.5, ipid: "fractional" });
    applyPlayerInfo({ $header: "PI", uid: null as unknown as number, ipid: "nullish" });
    applyPlayerInfo(null as unknown as { $header: "PI"; uid: number; ipid: string });
    expect(state.players[7].ipid).toBe("");
  });

  test("accepts a numeric string uid from an unfaithful peer", () => {
    addPlayer(7);
    applyPlayerInfo({ $header: "PI", uid: "7" as unknown as number, ipid: "ipid-7" });
    expect(state.players[7].ipid).toBe("ipid-7");
  });
});
