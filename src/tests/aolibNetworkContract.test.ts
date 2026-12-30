import { describe, it, expect } from "bun:test";
import * as ao from "aolib-ts";
import * as wire from "aolib-ts/wire";

// Contract tests for the aolib-ts network layer LemmyAO consumes directly.
// These pin what LemmyAO relies on, so a future aolib-ts release that breaks it
// fails here loudly. Targets the namespace-first surface: packet schemas under
// `ao.packets`, enums on the root, wire codecs under `aolib-ts/wire`.

// Every standard AO header LemmyAO drives through the typed send/on API. aolib-ts
// must cover all of these. AE/AM/AN (pagination cursors) were dropped from both
// the spec and LemmyAO. GP (Nyathena group pairing) is a JSON-only spec packet
// since aolib-ts 2.7.0 and is pinned separately below; PI and TP are still custom.
const LEMMY_HEADERS = [
  "ARUP", "ASS", "AUTH", "BB", "BD", "BN", "CC", "CH",
  "CHECK", "CI", "CT", "DE", "DONE", "EE", "EI", "EM", "FA", "FL", "FM",
  "HI", "HP", "ID", "JD", "KB", "KK", "LE", "MA", "MC", "MS", "PE", "PN",
  "PR", "PU", "PV", "RC", "RD", "RM", "RMC", "RT", "SC", "SI", "SM", "SP",
  "TI", "ZZ",
];

describe("aolib-ts packet coverage", () => {
  const supported = new Set([
    ...Object.keys(ao.packets.c2sSchemas),
    ...Object.keys(ao.packets.s2cSchemas),
  ]);

  it("covers every standard header LemmyAO uses", () => {
    const missing = LEMMY_HEADERS.filter((h) => !supported.has(h)).sort();
    expect(missing).toEqual([]);
  });

  it("keeps MS available in both directions", () => {
    expect("MS" in ao.packets.c2sSchemas).toBe(true);
    expect("MS" in ao.packets.s2cSchemas).toBe(true);
  });
});

describe("aolib-ts GP packet (Nyathena group pairing)", () => {
  it("is a JSON-only server->client spec packet", () => {
    expect("GP" in ao.packets.s2cSchemas).toBe(true);
    expect("GP" in ao.packets.c2sSchemas).toBe(false);
    expect(ao.packets.s2cSchemas.GP["x-json-only"]).toBe(true);
  });

  it("exposes ipid as a PU player data type", () => {
    expect(ao.PlayerDataType.ipid).toBe("ipid");
  });
});

describe("aolib-ts custom channel (carries PI and TP)", () => {
  it("exposes sendCustom/onCustom on both session roles", () => {
    const srv = ao.server({ send: () => {} });
    const cli = ao.client({ send: () => {} });
    expect(typeof srv.sendCustom).toBe("function");
    expect(typeof srv.onCustom).toBe("function");
    expect(typeof cli.sendCustom).toBe("function");
    expect(typeof cli.onCustom).toBe("function");
  });

  it("round-trips a registered custom packet through the fanta wire", () => {
    ao.registerPacket("CUSTOM", {
      fanta: {
        encode: (p) => [p.flag ? "1" : "0"],
        decode: (a) => ({ n: Number(a[0]), flag: a[1] === "1" }),
      },
      json: {
        encode: (p) => JSON.stringify(p),
        decode: (raw) => JSON.parse(raw) as Record<string, unknown>,
      },
    });
    const buf: string[] = [];
    const srv = ao.server({ send: (w) => buf.push(w) });
    srv.sendCustom({ $header: "CUSTOM", flag: true });
    expect(buf).toEqual(["CUSTOM#1#%"]);

    let got: Record<string, unknown> | undefined;
    const cli = ao.client({ send: () => {} });
    cli.onCustom("CUSTOM", (p) => { got = p as Record<string, unknown>; });
    cli.receive("CUSTOM#3#1#%");
    expect(got).toMatchObject({ n: 3, flag: true });
  });
});

describe("aolib-ts session: MS round-trip", () => {
  it("client -> server preserves the fields LemmyAO reads", () => {
    const buf: string[] = [];
    const srv = ao.server({ send: (w) => buf.push(w) });
    let received: Record<string, unknown> | undefined;
    const cli = ao.client({ send: () => {} });
    cli.on.MS((p) => { received = p as unknown as Record<string, unknown>; });

    srv.send.MS({
      character: "Phoenix",
      emote: "normal",
      message: "hello world",
      side: ao.Side.def,
      char_id: 7,
    });

    expect(buf).toHaveLength(1);
    cli.receive(buf[0]);
    expect(received).toMatchObject({
      character: "Phoenix",
      emote: "normal",
      message: "hello world",
      side: "def",
      char_id: 7,
    });
  });

  it("rejects an MS missing required fields instead of sending garbage", () => {
    const srv = ao.server({ send: () => {} });
    expect(() => srv.send.MS({ character: "Phoenix" } as never)).toThrow();
  });
});

describe("aolib-ts session: role direction guards", () => {
  it("a server session refuses to send a server->client packet", () => {
    const srv = ao.server({ send: () => {} });
    expect(() => (srv.send as Record<string, (p: unknown) => void>).BB!({ message: "x" }))
      .toThrow(/server -> client/);
  });

  it("a client session refuses to send a client->server packet", () => {
    const cli = ao.client({ send: () => {} });
    expect(() => (cli.send as Record<string, (p: unknown) => void>).HI!({ hdid: "x" }))
      .toThrow(/client -> server/);
  });
});

describe("aolib-ts wire format", () => {
  it("encodes HI as the AO wire string", () => {
    const buf: string[] = [];
    ao.server({ send: (w) => buf.push(w) }).send.HI({ hdid: "device-1" });
    expect(buf).toEqual(["HI#device-1#%"]);
  });
});

describe("aolib-ts export surface for a network consumer", () => {
  it("exposes the session factories on the root", () => {
    expect(typeof ao.server).toBe("function");
    expect(typeof ao.client).toBe("function");
  });

  it("exposes the wire codecs on the /wire subpath", () => {
    expect(typeof wire.encode).toBe("function");
    expect(typeof wire.decode).toBe("function");
  });

  it("re-exports the protocol enums LemmyAO builds packets with", () => {
    expect(ao.Side.def).toBe("def");
    expect(typeof ao.EmoteModifier).toBe("object");
    expect(typeof ao.DeskModifier).toBe("object");
  });
});
