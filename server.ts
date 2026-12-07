/**
 * Minimal joinable AO demo server for local testing.
 *
 * Serves the client + assets AND speaks enough of the AO protocol (via
 * aolib) to get clients into a single shared area, then relays IC (MS),
 * OOC (CT) and music (MC) to everyone. Not a real server: the demo login
 * exists only to test saved logins; no moderation or persistence. The areas
 * listed all share one room.
 *
 *   bun run server
 *   → open the printed URL, pick a character, chat. Open it in a second
 *     tab/browser to see messages relayed between clients.
 */

import {
  AuthState,
  client as aoClient,
  PlayerDataType,
  PlayerListUpdate,
  type ClientSession,
} from "aolib-ts";

const PORT = Number(process.env.PORT ?? 8081);

// Demo credentials for the e2e auto-login tests. Deliberately fake: the demo
// server is not a real auth system, it only speaks enough /login to exercise
// the client's saved-login flow.
const DEMO_LOGIN_USER = "demo";
const DEMO_LOGIN_PASS = "secret";
// Opt-in JSON wire, so e2e can exercise the client's JSON logins as well.
const JSON_MODE = process.env.DEMO_JSON === "1";

// Character roster offered to clients. Names must match character folders
// (lowercased) under the asset host. The local dev-assets 3D characters, a
// spine-capable name for that pipeline, plus a couple of vanilla names for 2D
// testing. ROSTER_SIZE=5000 pads it with generated names, to test large servers.
const ROSTER = ["Fenomeno3D", "test3d", "1127-cti", "SpineTest", "Phoenix", "Edgeworth"];
for (let i = ROSTER.length; i < Number(process.env.ROSTER_SIZE ?? 0); i++) ROSTER.push(`Extra${String(i).padStart(4, "0")}`);
// Areas come first in the SM list; everyone shares one room regardless of area.
const AREAS = ["Demo Area", "Courtroom", "Lobby"];
const MUSIC = [...AREAS, "=== Music ===", "Trial.opus", "Investigation.opus"];
const BACKGROUND = "gs4";

const FEATURES = [
  "fastloading",
  "yellowtext",
  "cccc_ic_support",
  "flipping",
  "looping_sfx",
  "effects",
  "y_offset",
];

const sessions = new Set<ClientSession>();
let playerSeq = 0;

const broadcast = (fn: (s: ClientSession) => void): void => {
  for (const s of sessions) {
    try {
      fn(s);
    } catch (err) {
      console.warn("[ao] broadcast error:", err);
    }
  }
};

// Evidence shared by everyone (one room).
const evidence: { name: string; description: string; image: string }[] = [];
const sendEvidence = () => broadcast((s) => s.send.LE({ evidence: [...evidence] }));

// The player list (PR/PU) every joined client sees.
type DemoPlayer = {
  id: number;
  name: string;
  charName: string;
  charId: number;
  showName: string;
  area: number;
  /** The emote field of their latest MS (a persona payload when they have one). */
  lastEmote: string;
};
const players = new Map<ClientSession, DemoPlayer>();

function sendPlayer(to: ClientSession, p: DemoPlayer) {
  to.send.PR({ id: p.id, type: PlayerListUpdate.add });
  to.send.PU({ id: p.id, type: PlayerDataType.char_name, data: p.charName });
  to.send.PU({ id: p.id, type: PlayerDataType.ooc_name, data: p.name });
  to.send.PU({ id: p.id, type: PlayerDataType.showname, data: p.showName });
  to.send.PU({ id: p.id, type: PlayerDataType.area_id, data: String(p.area) });
}

function updatePlayer(session: ClientSession, type: PlayerDataType, data: string) {
  const p = players.get(session);
  if (p) broadcast((s) => s.send.PU({ id: p.id, type, data }));
}

function leave(session: ClientSession) {
  const p = players.get(session);
  if (!p) return;
  players.delete(session);
  broadcast((s) => s.send.PR({ id: p.id, type: PlayerListUpdate.remove }));
}

// Assets (characters/, background/, sounds/) are served from this server, so
// tell clients to fetch from here, under the host they reached us by. They only
// adopt it if they didn't join with an explicit ?asset= override.
function setupSession(ws: { send(data: string): void }, assetUrl: string): ClientSession {
  const session = aoClient({
    send: (wire) => ws.send(wire),
    onUnhandled: (header) => {
      // CH (keep-alive) and anything else we don't model: ignore quietly.
      if (header !== "CH") console.log("[ao] unhandled", header);
    },
  });

  const playerId = ++playerSeq;
  let loginPrompt = false;

  const replyLogin = (ok: boolean) => {
    session.send.AUTH({ auth_state: ok ? AuthState.success : AuthState.failed });
    session.send.CT({
      name: "Server",
      message: ok ? "Logged in as moderator." : "Incorrect password.",
      is_from_server: true,
    });
  };

  session.on.HI(() => {
    session.send.ID({ player_id: playerId, software: "LemmyAO-demo", version: "1.0" });
    session.send.FL({ features: FEATURES });
    // Point the client at this server's asset host (before the char list is
    // fetched, so char.ini / icons resolve here).
    session.send.ASS({ asset_url: assetUrl });
  });

  session.on.ID(() => {
    session.send.PN({
      player_count: sessions.size,
      max_players: 100,
      server_description: "LemmyAO demo server",
    });
  });

  session.on.askchaa(() => {
    session.send.SI({ char_count: ROSTER.length, evi_count: 0, mus_count: MUSIC.length });
  });

  session.on.RC(() => {
    session.send.SC({
      char_data: ROSTER.map((name) => ({ name, desc: "", evidence: "" })),
    });
  });

  session.on.RM(() => {
    session.send.SM({ music_list: MUSIC.map((name) => ({ name })) });
  });

  session.on.RD(() => {
    session.send.BN({ background: BACKGROUND });
    session.send.DONE({});
    session.send.LE({ evidence: [...evidence] });
    const me: DemoPlayer = { id: playerId, name: "", charName: "", charId: -1, showName: "", area: 0, lastEmote: "" };
    for (const other of players.values()) sendPlayer(session, other);
    players.set(session, me);
    broadcast((s) => sendPlayer(s, me));
  });

  session.on.CC((packet) => {
    session.send.PV({ player_id: playerId, char_id: packet.char_id } as never);
    const me = players.get(session);
    if (me) {
      me.charName = ROSTER[packet.char_id] ?? "";
      me.charId = packet.char_id;
    }
    updatePlayer(session, PlayerDataType.char_name, me?.charName ?? "");
  });

  session.on.PE((p) => {
    evidence.push({ name: p.name, description: p.description, image: p.image });
    sendEvidence();
  });
  session.on.EE((p) => {
    if (!evidence[p.id]) return;
    evidence[p.id] = { name: p.name, description: p.description, image: p.image };
    sendEvidence();
  });
  session.on.DE((p) => {
    evidence.splice(p.id, 1);
    sendEvidence();
  });

  // Keep-alive: some clients expect a CHECK echo.
  try {
    session.on.CH(() => session.send.CHECK({} as never));
  } catch {
    /* CH/CHECK not in registry — ignore */
  }

  // Relay chat / OOC / music to everyone (including the sender, which is how
  // AO clients render their own messages).
  session.on.MS((packet) => {
    console.log(`[ao] MS from char_id=${(packet as { char_id: number }).char_id} -> ${sessions.size} clients: ${(packet as { message: string }).message}`);
    const me = players.get(session);
    const emote = String((packet as { emote?: string }).emote ?? "");
    if (me) me.lastEmote = emote;
    // Pair fields are server-owned: fill the partner's name and their latest
    // emote (persona payload included) from the character the sender paired.
    const pairedCharId = Number((packet as { paired_charid?: number }).paired_charid ?? -1);
    let outbound = packet as unknown as Record<string, unknown>;
    if (pairedCharId >= 0) {
      const partner = [...players.values()].find((p) => p.charId === pairedCharId);
      if (partner) {
        outbound = {
          ...outbound,
          paired_name: partner.charName,
          paired_emote: partner.lastEmote || "normal",
        };
      }
    }
    broadcast((s) => s.send.MS(outbound as never));
    const showname = (packet as { showname: string }).showname;
    if (me && me.showName !== showname) {
      me.showName = showname;
      updatePlayer(session, PlayerDataType.showname, showname);
    }
  });
  session.on.CT((packet) => {
    const message = (packet as { message: string }).message;
    // Demo login: /login opens an Akashi-style prompt, /login <args> takes
    // either the KFO password-only or the Athena username + password form.
    if (message === "/login") {
      loginPrompt = true;
      session.send.CT({
        name: "Server",
        message: "Entering login prompt.\nPlease enter your username and password.",
        is_from_server: true,
      });
      return;
    }
    if (loginPrompt) {
      loginPrompt = false;
      const [user, pass, extra] = message.split(" ");
      replyLogin(extra === undefined && user === DEMO_LOGIN_USER && pass === DEMO_LOGIN_PASS);
      return;
    }
    if (message.startsWith("/login ")) {
      const args = message.slice("/login ".length);
      replyLogin(args === DEMO_LOGIN_PASS || args === `${DEMO_LOGIN_USER} ${DEMO_LOGIN_PASS}`);
      return;
    }
    if (message.startsWith("/bb ")) return session.send.BB({ message: message.slice(4) } as never);
    // Pairing is a server command; the client also sends paired_charid on its
    // own messages, so the demo server only needs to swallow the command.
    if (/^\/pair( |$)|^\/unpair$/.test(message)) return;
    const me = players.get(session);
    const name = (packet as { name: string }).name;
    if (me && me.name !== name) {
      me.name = name;
      updatePlayer(session, PlayerDataType.ooc_name, name);
    }
    broadcast((s) => s.send.CT(packet as never));
  });
  session.on.RT((packet) => broadcast((s) => s.send.RT(packet as never)));
  // MC carrying an area name is a move, not a song. Moves are only reported (IC is shared);
  // the Lobby is locked, to try a refused move.
  session.on.MC((packet) => {
    const area = AREAS.indexOf((packet as { name: string }).name);
    if (area < 0) return broadcast((s) => s.send.MC(packet as never));
    const me = players.get(session);
    if (AREAS[area] === "Lobby") {
      return session.send.CT({ name: "Server", message: "The Lobby is locked.", is_from_server: true } as never);
    }
    if (me && me.area !== area) {
      me.area = area;
      updatePlayer(session, PlayerDataType.area_id, String(area));
    }
  });

  return session;
}

// Lets a client served from elsewhere (e.g. the Vite dev server) use these assets.
const CORS = { "Access-Control-Allow-Origin": "*" };

// Same-origin proxy for the ShinyColors costume files: cf-static.shinycolors.moe
// sends no CORS headers, and caching here keeps that host quiet.
const SHINYCOLORS_CDN = "https://cf-static.shinycolors.moe";

async function proxyShinycolors(pathname: string): Promise<Response> {
  const path = pathname.slice("/shinycolors".length);
  if (path.includes("..")) return new Response("Bad path", { status: 400 });
  try {
    const upstream = await fetch(`${SHINYCOLORS_CDN}${path}`);
    if (!upstream.ok) return new Response("", { status: upstream.status });
    return new Response(upstream.body, {
      headers: {
        "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
        ...CORS,
      },
    });
  } catch {
    return new Response("Upstream unavailable", { status: 502 });
  }
}

const staticFile = async (pathname: string): Promise<Response | null> => {
  const built = Bun.file(`./dist${pathname === "/" ? "/index.html" : pathname}`);
  if (await built.exists()) return new Response(built, { headers: CORS });
  const local = Bun.file(`./dev-assets${decodeURIComponent(pathname)}`);
  if (await local.exists()) return new Response(local, { headers: CORS });
  return null;
};

const server = Bun.serve<{ session: ClientSession | null; assetUrl: string }>({
  port: PORT,
  development: true,
  async fetch(req, srv) {
    // Upgrade AO WebSocket connections.
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const assetUrl = `http://${req.headers.get("host") ?? `localhost:${PORT}`}/`;
      if (srv.upgrade(req, { data: { session: null, assetUrl } })) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }
    const url = new URL(req.url);
    if (url.pathname.startsWith("/shinycolors/")) return proxyShinycolors(url.pathname);
    return (await staticFile(url.pathname)) ?? new Response("Not found", { status: 404 });
  },
  websocket: {
    open(ws) {
      ws.data.session = setupSession(ws, ws.data.assetUrl);
      sessions.add(ws.data.session);
      // The client waits for a decryptor packet before sending HI.
      ws.data.session.send.decryptor({ value: JSON_MODE ? "JSON" : "NOENCRYPT" } as never);
      console.log(`[ao] client connected (${sessions.size} online)`);
    },
    message(ws, msg) {
      ws.data.session?.receive(typeof msg === "string" ? msg : msg.toString());
    },
    close(ws) {
      if (ws.data.session) {
        sessions.delete(ws.data.session);
        leave(ws.data.session);
        ws.data.session.close();
      }
      console.log(`[ao] client disconnected (${sessions.size} online)`);
    },
  },
});

const base = `http://localhost:${server.port}`;
console.log(`LemmyAO demo server on ${base}`);
console.log(`Join: ${base}/client.html?connect=ws://localhost:${server.port}`);
