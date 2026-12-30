import { beforeEach, describe, expect, test } from "bun:test";
import * as ao from "aolib-ts";
import { applyGroupPair, groupPair, setGroupPair, type GP } from "../groupPair";
import { registerProtocol } from "../registerProtocol";

type Member = GP["members"][number];

const member = (charID: number, order: number): Member => ({
  uid: charID,
  char_id: charID,
  name: "Phoenix",
  emote: "normal",
  side: "def",
  offset: { x: 0, y: 0 },
  flip: "none",
  order,
});

const roster = (members: Member[]): GP => ({ $header: "GP", group_id: "g1", members });

beforeEach(() => {
  setGroupPair(null);
});

describe("GP group pairing roster", () => {
  test("a roster of two or more members becomes the live group", () => {
    const gp = roster([member(1, 0), member(2, 1)]);
    applyGroupPair(gp);
    expect(groupPair).toEqual(gp);
  });

  test("a one-member roster clears the group", () => {
    applyGroupPair(roster([member(1, 0), member(2, 1)]));
    applyGroupPair(roster([member(1, 0)]));
    expect(groupPair).toBeNull();
  });

  test("registerProtocol wires the spec GP handler, and JSON GP frames reach the roster", () => {
    const server = ao.server({ send: () => {} });
    const client = ao.client({ send: () => {} });
    expect(() => registerProtocol(server, client)).not.toThrow();

    const gp = roster([member(1, 0), member(2, 1)]);
    server.receive(JSON.stringify(gp));
    expect(groupPair).toEqual(gp);

    server.receive(JSON.stringify(roster([member(2, 0)])));
    expect(groupPair).toBeNull();
  });

  test("a FantaCode GP frame is not decoded (GP is JSON-only)", () => {
    const server = ao.server({ send: () => {} });
    const client = ao.client({ send: () => {} });
    registerProtocol(server, client);
    server.receive("GP#%");
    expect(groupPair).toBeNull();
  });
});
