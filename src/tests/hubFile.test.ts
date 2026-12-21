import { beforeEach, describe, expect, test } from "bun:test";
import { Connection } from "../core/connection";
import { coreHandlers } from "../core/protocol";
import {
  decodeHubCode,
  hubFileName,
  hubFileFromText,
  hubFileText,
  hubImportCommand,
  requestHubExport,
} from "../ui/client/hubFile";

/** The exact code the server produced for the Movie Studio 3 Hub in chat. */
const STUDIO_CODE =
  "HUB1.eyJ2IjoxLCJuYW1lIjoiTW92aWUgU3R1ZGlvIDMgSHViIiwicm9vbXMiOlt7Im5hbWUiOiJNb3ZpZSBTdHVkaW8gMyIsImJnIjoiZ3M0In0seyJuYW1lIjoiYm9vMSIsImJnIjoiZ3M0In0seyJuYW1lIjoiYm9vMiIsImJnIjoiZ3M0In1dfQ";
const STUDIO_JSON =
  '{"v":1,"name":"Movie Studio 3 Hub","rooms":[{"name":"Movie Studio 3","bg":"gs4"},{"name":"boo1","bg":"gs4"},{"name":"boo2","bg":"gs4"}]}';

/** Packs JSON the way the server does when gzip makes a shorter code. */
async function gzipCode(json: string): Promise<string> {
  const body = new Response(json).body;
  if (!body) throw new Error("test setup: no body");
  const zipped = new Uint8Array(await new Response(body.pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  let binary = "";
  for (const byte of zipped) binary += String.fromCharCode(byte);
  const base64url = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return `HUB1.${base64url}`;
}

let outbound: { $header: string; [field: string]: unknown }[];
let conn: Connection;

/** A local-mode connection with the core handlers, recording the CT packets sent. */
function connect() {
  outbound = [];
  conn = new Connection({
    url: "",
    local: true,
    disableJson: true,
    hdid: "hd",
    software: "LemmyAO",
    version: "test",
    register: (server, clientSession) => {
      const handlers = coreHandlers(conn) as Record<string, (p: unknown) => void>;
      for (const [header, fn] of Object.entries(handlers)) {
        (server.on as unknown as Record<string, (h: (p: unknown) => void) => void>)[header](fn);
      }
      (clientSession.on as unknown as Record<string, (h: (p: never) => void) => void>).CT((p) => outbound.push(p));
    },
  });
  conn.connect();
}

const receive = (wire: string) => conn.server.receive(wire);

beforeEach(() => {
  connect();
});

describe("hub config files", () => {
  test("decodes the HUB1 code the server printed in chat", async () => {
    expect(await decodeHubCode(STUDIO_CODE)).toEqual(JSON.parse(STUDIO_JSON));
  });

  test("decodes a gzip-packed HUB1 code", async () => {
    const code = await gzipCode(STUDIO_JSON);
    expect(code).not.toBe(STUDIO_CODE);
    expect(await decodeHubCode(code)).toEqual(JSON.parse(STUDIO_JSON));
  });

  test("rejects damaged or foreign codes with readable reasons", async () => {
    await expect(decodeHubCode("not a code")).rejects.toThrow("isn't a hub config code");
    await expect(decodeHubCode("HUB1.@@@")).rejects.toThrow("damaged or incomplete");
    await expect(decodeHubCode(`HUB1.${btoa("not json").replace(/=+$/, "")}`)).rejects.toThrow("valid JSON");
    await expect(decodeHubCode(await gzipCode('{"v":2,"rooms":[{"name":"x"}]}'))).rejects.toThrow("newer version");
    await expect(decodeHubCode(await gzipCode('{"v":1,"rooms":[]}'))).rejects.toThrow("no rooms");
  });

  test("accepts pretty JSON and minifies it into the /hub import command", () => {
    const pretty = JSON.stringify(JSON.parse(STUDIO_JSON), null, 2);
    const command = hubImportCommand(pretty);
    expect(command).toBe(`/hub import ${STUDIO_JSON}`);
    expect(command.includes("\n")).toBe(false);
  });

  test("refuses a config too big to paste in chat and points at a link", () => {
    const big = JSON.stringify({ v: 1, name: "Big Hub", rooms: [{ name: "Big", doc: "a".repeat(70 * 1024) }] });
    expect(() => hubImportCommand(big)).toThrow("Discord or Catbox");
  });

  test("names the download after the hub", () => {
    expect(hubFileName({ name: "Movie Studio 3 Hub" })).toBe("movie-studio-3-hub.json");
    expect(hubFileName({})).toBe("hub.json");
    expect(hubFileName({ name: "  " })).toBe("hub.json");
  });

  test("hubFileText is the compact one-line JSON", () => {
    expect(hubFileText(hubFileFromText(STUDIO_JSON))).toBe(STUDIO_JSON);
  });
});

describe("exporting through the server", () => {
  test("/hub save asks the server and decodes the code it replies with", async () => {
    const pending = requestHubExport(1000);
    expect(outbound.at(-1)).toMatchObject({ $header: "CT", message: "/hub save" });
    receive(`CT#Server#${STUDIO_CODE}#%`);
    const file = await pending;
    expect(file.name).toBe("Movie Studio 3 Hub");
    expect(file.rooms).toHaveLength(3);
  });

  test("a refusal from the server becomes the export error", async () => {
    const pending = requestHubExport(25);
    receive("CT#Server#You are not in a hub. Use /gm to claim this room.#%");
    await expect(pending).rejects.toThrow("You are not in a hub");
  });

  test("no reply at all gives the default guidance", async () => {
    await expect(requestHubExport(20)).rejects.toThrow("stand in your hub as its GM");
  });

  test("a code that arrived before the request is not taken as the answer", async () => {
    receive(`CT#Server#${STUDIO_CODE}#%`);
    await expect(requestHubExport(25)).rejects.toThrow("stand in your hub as its GM");
  });
});
