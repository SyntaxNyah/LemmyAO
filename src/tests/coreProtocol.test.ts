import { describe, test, expect, beforeEach } from "bun:test";
import {
  AuthState,
  DeskModifier,
  EmoteModifier,
  JudgeState,
  MusicChannel,
  PenaltyBar,
  PlayerDataType,
  PlayerListUpdate,
  RTAnimation,
  ShoutModifier,
  Side,
  TimerCommand,
  type packets,
} from "aolib-ts";
import { Connection } from "../core/connection";
import { coreHandlers } from "../core/protocol";
import { state, LOG_LIMIT } from "../core/state";
import {
  draft,
  sendIC,
  sendOOC,
  pickCharacter,
  changeArea,
  changeHealth,
  setMuted,
  resetDraftAfterSend,
  pairWith,
  unpair,
} from "../core/commands";
import { setSetting } from "../core/settings";
import { icLogAsText, pairMentions } from "../core/log";
import { on } from "../core/events";

type C2S = keyof packets.C2SOutputs;
const REPLIES: C2S[] = ["HI", "ID", "askchaa", "RC", "RM", "RD", "CH"];
const COMMANDS: C2S[] = ["MS", "CC", "MC", "CT", "HP", "RT", "ZZ", "MA", "PE", "EE", "DE"];

let sent: string[];
/** Decoded packets the commands sent, in order. */
let outbound: { $header: string; [field: string]: unknown }[];
let conn: Connection;

/** A local-mode connection with only the core handlers, recording what it sends. */
function connect() {
  sent = [];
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
      for (const header of REPLIES) {
        (clientSession.on as unknown as Record<string, (h: () => void) => void>)[header](() =>
          sent.push(header),
        );
      }
      for (const header of COMMANDS) {
        (clientSession.on as unknown as Record<string, (h: (p: never) => void) => void>)[header](
          (p) => outbound.push(p),
        );
      }
    },
  });
  conn.connect();
}

const receive = (wire: string) => conn.server.receive(wire);

beforeEach(() => {
  state.server.assetHost = "https://attorneyoffline.de/base/";
  state.icLog.length = 0;
  state.oocLog.length = 0;
  connect();
});

describe("handshake", () => {
  test("local mode says hello right away", () => {
    expect(state.connection.status).toBe("handshaking");
    expect(sent).toEqual(["HI"]);
  });

  test("replies to each step and records server info", () => {
    receive("ID#3#akashi#1.9#%");
    receive("PN#5#100#a nice place#%");
    receive("SI#2#0#3#%");
    receive("SC#Phoenix&lawyer&0&#Edgeworth&prosecutor&0&#%");
    receive("SM#Lobby#Courtroom#== Music ==#trial.opus#%");
    receive("DONE#%");

    expect(sent).toEqual(["HI", "ID", "askchaa", "RC", "RM", "RD"]);
    expect(state.server).toMatchObject({
      playerId: 3,
      software: "akashi",
      playerCount: 5,
      maxPlayers: 100,
      description: "a nice place",
      charCount: 2,
      musicCount: 3,
    });
    expect(state.characters.map((c) => c.name)).toEqual(["Phoenix", "Edgeworth"]);
    expect(state.connection.status).toBe("joined");
    expect(state.connection.wasJoined).toBe(true);
  });

  test("emits joined once the server is done", () => {
    let joined = 0;
    const off = on("joined", () => joined++);
    receive("DONE#%");
    off();
    expect(joined).toBe(1);
  });

  test("reconnecting clears what the last session learned", () => {
    receive("SM#Lobby#a.opus#%");
    receive("KK#bye#%");
    connect();
    expect(state.areas).toEqual([]);
    expect(state.connection.removal).toBeNull();
  });
});

describe("areas and music", () => {
  test("the entry before the first song is a music category", () => {
    receive("SM#Lobby#Courtroom#== Music ==#trial.opus#cross.mp3#%");
    expect(state.areas.map((a) => a.name)).toEqual(["Lobby", "Courtroom"]);
    expect(state.music).toEqual(["== Music ==", "trial.opus", "cross.mp3"]);
  });

  test("ARUP updates one column with a value per area", () => {
    receive("SM#Lobby#Courtroom#== Music ==#x.opus#%");
    receive("ARUP#0#4#2#%");
    receive("ARUP#1#CASING#LOOKING-FOR-PLAYERS#%");
    receive("ARUP#3#FREE#LOCKED#%");
    expect(state.areas[0]).toMatchObject({ players: 4, status: "CASING", lock: "FREE" });
    expect(state.areas[1]).toMatchObject({ players: 2, status: "LOOKING-FOR-PLAYERS", lock: "LOCKED" });
  });

  test("ARUP before the area list is ignored", () => {
    receive("ARUP#0#4#2#%");
    expect(state.areas).toEqual([]);
  });

  test("FA and FM replace their lists", () => {
    receive("SM#Lobby#a.opus#b.opus#%");
    receive("FA#One#Two#%");
    receive("FM#c.opus#%");
    expect(state.areas.map((a) => a.name)).toEqual(["One", "Two"]);
    expect(state.music).toEqual(["c.opus"]);
  });

  test("SM keeps hub rooms in the master list while FA collapses them", () => {
    const hub = "🌍[H3] Corner ▸ double-click to see its rooms";
    receive("SM#Lobby#Hub Root#RP Room#Court#== Music ==#a.opus#%");
    receive(`FA#Lobby#${hub}#Court#%`);

    // The live FA view is collapsed, but the global list still has the rooms
    // so player area IDs continue to resolve.
    expect(state.areas.map((a) => a.name)).toEqual(["Lobby", hub, "Court"]);
    expect(state.areaView).toEqual(["Lobby", hub, "Court"]);
    expect(state.masterAreas.map((a) => a.name)).toEqual([
      "Lobby",
      "Hub Root",
      "RP Room",
      "Court",
    ]);

    // Standing inside the hub makes the FA flat; the tree keeps its collapse.
    receive("FA#Lobby#Hub Root#RP Room#Court#%");
    expect(state.areaView).toEqual(["Lobby", hub, "Court"]);
    expect(state.masterAreas.map((a) => a.name)).toContain("RP Room");
  });

  test("a hub browse response is cached and immediately closed", () => {
    const hub = "🌍[H3] Corner ▸ double-click to see its rooms";
    receive("SM#Lobby#Hub Root#RP Room#Court#== Music ==#a.opus#%");
    receive(`FA#Lobby#${hub}#Court#%`);

    state.pendingHubExpand = 3;
    outbound.length = 0;
    receive("FA#◀ Back to the area list#Hub Root#RP Room#%");

    expect(state.learnedHubRooms[3]).toEqual(["Hub Root", "RP Room"]);
    expect(state.areaView).toEqual(["Lobby", hub, "Court"]);
    expect(state.pendingHubExpand).toBeNull();
    expect(outbound).toContainEqual(
      expect.objectContaining({ $header: "MC", name: "◀ Back to the area list" }),
    );
  });

  test("a browse response rebuilds a missing master list from learned rooms", () => {
    const hub = "🌍[H3] Corner ▸ double-click to see its rooms";
    // No SM: only the collapsed FA is available.
    receive(`FA#Lobby#${hub}#Court#%`);
    expect(state.masterAreas.map((a) => a.name)).toEqual(["Lobby", hub, "Court"]);

    state.pendingHubExpand = 3;
    receive("FA#◀ Back to the area list#Hub Root#RP Room#%");

    expect(state.masterAreas.map((a) => a.name)).toEqual([
      "Lobby",
      "Hub Root",
      "RP Room",
      "Court",
    ]);
  });

  test("TP master/view survive later FA views", () => {
    const hub = "🌍[H3] Corner ▸ double-click to see its rooms";
    state.topologyReady = true;
    state.masterAreas = ["Lobby", "Hub Root", "RP Room", "Court"].map((name) => ({
      name,
      players: 0,
      status: "IDLE",
      caseManager: "",
      lock: "FREE",
    }));
    state.areaView = ["Lobby", hub, "Court"];

    receive("FA#Lobby#Hub Root#RP Room#Court#%");

    expect(state.areas.map((a) => a.name)).toEqual(["Lobby", "Hub Root", "RP Room", "Court"]);
    expect(state.masterAreas.map((a) => a.name)).toEqual([
      "Lobby",
      "Hub Root",
      "RP Room",
      "Court",
    ]);
    expect(state.areaView).toEqual(["Lobby", hub, "Court"]);
  });
});

describe("characters", () => {
  test("CharsCheck marks taken slots", () => {
    receive("SC#A#B#C#%");
    receive("CharsCheck#-1#0#-1#%");
    expect(state.characters.map((c) => c.taken)).toEqual([true, false, true]);
  });

  test("PV sets our character", () => {
    receive("PV#3#CID#7#%");
    expect(state.self.charId).toBe(7);
  });
});

describe("server notices", () => {
  test("features are recorded", () => {
    receive("FL#yellowtext#flipping#%");
    expect(state.server.features).toEqual(["yellowtext", "flipping"]);
  });

  test("the server asset host replaces only the default one", () => {
    receive("ASS#https://assets.example/base/#%");
    expect(state.server.assetHost).toBe("https://assets.example/base/");
    receive("ASS#https://other.example/#%");
    expect(state.server.assetHost).toBe("https://assets.example/base/");
  });

  test("an explicit asset host is kept", () => {
    state.server.assetHost = "https://mine.example/";
    receive("ASS#https://assets.example/base/#%");
    expect(state.server.assetHost).toBe("https://mine.example/");
  });

  test("kicks and bans are recorded", () => {
    receive("KK#spamming#%");
    expect(state.connection.removal).toEqual({ kind: "kicked", reason: "spamming" });
    receive("KB#for real#%");
    expect(state.connection.removal).toEqual({ kind: "banned", reason: "for real" });
  });

  test("server warnings queue until dismissed", () => {
    receive("BB#Read the rules#%");
    receive("BB#Second#%");
    expect(state.alerts).toEqual(["Read the rules", "Second"]);
  });
});

describe("court and logs", () => {
  const server = () => conn.clientSession.send;

  test("evidence list and single updates", () => {
    server().LE({ evidence: [{ name: "Badge", description: "Shiny", image: "badge.png" }] });
    server().EI({ id: 1, details: { name: "Knife", description: "Sharp", type: "", image: "knife.png" } } as never);
    expect(state.evidence.map((e) => e.name)).toEqual(["Badge", "Knife"]);
    expect(state.evidence[1].image).toBe("knife.png");
  });

  test("players join, update and leave", () => {
    receive("SC#Phoenix#Edgeworth#%");
    server().PR({ id: 4, type: PlayerListUpdate.add });
    server().PU({ id: 4, type: PlayerDataType.char_name, data: "edgeworth" });
    server().PU({ id: 4, type: PlayerDataType.area_id, data: "2" });
    server().PU({ id: 9, type: PlayerDataType.ooc_name, data: "ghost" });
    expect(state.players[4]).toMatchObject({ charName: "edgeworth", charId: 1, area: 2 });
    expect(state.players[9]).toBeUndefined();
    server().PR({ id: 4, type: PlayerListUpdate.remove });
    expect(state.players[4]).toBeUndefined();
  });

  test("PU ipid updates a player's IPID and an empty one never clears it", () => {
    server().PR({ id: 5, type: PlayerListUpdate.add });
    server().PU({ id: 5, type: PlayerDataType.ipid, data: "ipid-5" });
    expect(state.players[5].ipid).toBe("ipid-5");
    server().PU({ id: 5, type: PlayerDataType.ipid, data: "" });
    expect(state.players[5].ipid).toBe("ipid-5");
  });

  test("OOC chat, modcalls and case alerts are logged", () => {
    const calls: string[] = [];
    const off = on("modcall", (r) => calls.push(r));
    server().CT({ name: "Maya", message: "hi", is_from_server: false });
    server().ZZ({ reason: "help" });
    server().CASEA({
      message: "trial",
      need_def: true,
      need_pro: false,
      need_judge: true,
      need_jury: false,
      need_steno: false,
    });
    off();
    expect(state.oocLog.map((e) => e.kind)).toEqual(["chat", "modcall", "case"]);
    const caseAlert = state.oocLog[2];
    expect(caseAlert.kind === "case" && [...caseAlert.roles]).toEqual(["Defense", "Judge"]);
    expect(calls).toEqual(["help"]);
  });

  test("IC messages are logged once and handed to the viewport", () => {
    const shown: string[] = [];
    const off = on("icMessage", (p) => shown.push(p.message));
    const ms = { character: "Phoenix", emote: "normal", message: "Objection!", side: Side.def, char_id: 0 };
    server().MS(ms);
    server().MS(ms);
    server().MS({ ...ms, message: "Hold it!" });
    off();
    expect(shown).toEqual(["Objection!", "Hold it!"]);
    expect(state.icLog.map((e) => e.kind === "message" && e.message)).toEqual(["Objection!", "Hold it!"]);
  });

  test("music changes are tracked per channel and logged", () => {
    server().MC({ name: "trial.opus", char_id: 0, looping: true, channel: MusicChannel.music } as never);
    expect(state.court.music.music).toEqual({ track: "trial.opus", looping: true });
    expect(state.icLog.at(-1)).toMatchObject({ kind: "music", track: "trial.opus" });
  });

  test("health, testimony, timers, judge controls and auth", () => {
    server().HP({ bar: PenaltyBar.prosecution, value: 3 });
    server().RT({ animation: RTAnimation.cross_examination } as never);
    server().TI({ timer_id: 1, command: TimerCommand.show, time: 0 } as never);
    server().TI({ timer_id: 1, command: TimerCommand.start, time: 60000 });
    server().JD({ state: JudgeState.shown });
    server().AUTH({ auth_state: AuthState.success });
    server().SP({ side: Side.pro });
    server().BN({ background: "gs4", position: "" } as never);

    expect(state.court.hp).toEqual({ defense: 10, prosecution: 3 });
    expect(state.court.testimony).toBe(RTAnimation.cross_examination);
    expect(state.court.timers[1]).toMatchObject({ visible: true, running: true, time: 60000 });
    expect(state.self).toMatchObject({ judgeControls: "shown", moderator: true, side: "pro" });
    expect(state.court.background).toBe("gs4");

    server().RT({ animation: RTAnimation.end_animation } as never);
    expect(state.court.testimony).toBeNull();
  });

  test("AUTH reports the login result to listeners", () => {
    const seen: string[] = [];
    const off = on("auth", (auth) => seen.push(auth));
    server().AUTH({ auth_state: AuthState.success });
    server().AUTH({ auth_state: AuthState.failed });
    off();

    expect(seen).toEqual([AuthState.success, AuthState.failed]);
    expect(state.self.moderator).toBe(false);
  });

  test("CT reports server messages for prompt watchers", () => {
    const seen: string[] = [];
    const off = on("ooc", (packet) => {
      if (packet.is_from_server) seen.push(packet.message);
    });
    server().CT({ name: "Server", message: "Please enter your username and password.", is_from_server: true });
    server().CT({ name: "Maya", message: "hi", is_from_server: false });
    off();

    expect(seen).toEqual(["Please enter your username and password."]);
  });

  test("logs are capped", () => {
    for (let i = 0; i < LOG_LIMIT + 5; i++) server().CT({ name: "a", message: String(i), is_from_server: false });
    expect(state.oocLog).toHaveLength(LOG_LIMIT);
    expect(state.oocLog[0]).toMatchObject({ message: "5" });
  });
});

describe("commands", () => {
  const joinAs = (charId: number) => {
    receive("SC#Phoenix#Edgeworth#%");
    receive("SM#Lobby#Courtroom#== Music ==#a.opus#%");
    receive("PV#1#CID#" + charId + "#%");
  };

  beforeEach(() => {
    resetDraftAfterSend();
    Object.assign(draft, {
      emote: {
        preanim: "think",
        anim: "normal",
        modifier: EmoteModifier.preanim,
        deskModifier: DeskModifier.hidden,
        sfx: "deskslam",
        sfxDelay: 120,
      },
      side: Side.def,
      evidence: -1,
    });
  });

  test("sendIC builds MS from the draft", () => {
    joinAs(0);
    Object.assign(draft, { message: "Take that!", shout: ShoutModifier.take_that, evidence: 2, sendSfx: true, sendPreanim: true });
    expect(sendIC()).toBe(true);
    expect(outbound.at(-1)).toMatchObject({
      $header: "MS",
      character: "Phoenix",
      emote: "normal",
      message: "Take that!",
      side: "def",
      emote_modifier: "preanim",
      desk_modifier: "hidden",
      sfx_name: "deskslam",
      sfx_delay: 3,
      shout_modifier: "take_that",
      evidence_id: 3,
      char_id: 0,
    });
  });

  test("sendIC sends the iniswap folder while keeping our roster slot", () => {
    joinAs(0);
    draft.message = "swapped";
    state.self.iniswap = "Maya";
    try {
      expect(sendIC()).toBe(true);
      expect(outbound.at(-1)).toMatchObject({ $header: "MS", character: "Maya", char_id: 0 });
    } finally {
      state.self.iniswap = "";
    }
  });

  test("long IC messages are queued and later parts drop one-shot effects", async () => {
    joinAs(0);
    setSetting("splitMessages", true);
    setSetting("messageSplitLimit", 125);
    setSetting("messageSplitDelay", 1);
    Object.assign(draft, {
      message: "a".repeat(250),
      shout: ShoutModifier.take_that,
      evidence: 2,
      sendSfx: true,
      sendPreanim: true,
      flash: true,
      screenshake: true,
      loopSfx: true,
    });
    try {
      expect(sendIC()).toBe(true);
      const first = outbound.filter((p) => p.$header === "MS");
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({
        message: "a".repeat(125),
        shout_modifier: "take_that",
        evidence_id: 3,
        sfx_name: "deskslam",
        realization: true,
        screenshake: true,
      });

      await new Promise((resolve) => setTimeout(resolve, 1150));
      const parts = outbound.filter((p) => p.$header === "MS");
      expect(parts.map((p) => String(p.message).length)).toEqual([125, 125]);
      expect(parts[1]).toMatchObject({
        shout_modifier: "none",
        evidence_id: 0,
        sfx_name: "0",
        realization: false,
        screenshake: false,
        sfx_looping: false,
      });

    } finally {
      setSetting("splitMessages", true);
      setSetting("messageSplitLimit", 250);
      setSetting("messageSplitDelay", 6);
    }
  });

  test("the preanim toggle only flips plain emotes", () => {
    joinAs(0);
    sendIC();
    expect(outbound.at(-1)).toMatchObject({ emote_modifier: "no_preanim", sfx_name: "0", sfx_delay: 0 });

    draft.emote!.modifier = EmoteModifier.zoom;
    draft.sendPreanim = true;
    sendIC();
    expect(outbound.at(-1)).toMatchObject({ emote_modifier: "zoom" });
  });

  test("the preanim opt-out forces no_preanim at send", () => {
    joinAs(0);
    draft.sendPreanim = true;
    setSetting("disablePreanim", true);
    try {
      sendIC();
      expect(outbound.at(-1)).toMatchObject({ emote_modifier: "no_preanim" });
    } finally {
      setSetting("disablePreanim", false);
    }
  });

  test("sendIC refuses without a character or emote", () => {
    expect(sendIC()).toBe(false);
    joinAs(0);
    draft.emote = null;
    expect(sendIC()).toBe(false);
    expect(outbound.filter((p) => p.$header === "MS")).toHaveLength(0);
  });

  test("evidence that leaves the list is disarmed and not sent", () => {
    joinAs(0);
    const server = () => conn.clientSession.send;
    server().LE({
      evidence: [
        { name: "Badge", description: "Shiny", image: "badge.png" },
        { name: "Knife", description: "Sharp", image: "knife.png" },
      ],
    });
    draft.evidence = 1;
    draft.message = "presenting";
    // Someone deletes the first item: the armed index is now past the end.
    server().LE({ evidence: [{ name: "Knife", description: "Sharp", image: "knife.png" }] });
    expect(draft.evidence).toBe(-1);
    expect(sendIC()).toBe(true);
    expect(outbound.at(-1)).toMatchObject({ evidence_id: 0 });
  });

  test("an armed evidence item stays armed when the list grows", () => {
    joinAs(0);
    const server = () => conn.clientSession.send;
    server().LE({ evidence: [{ name: "Badge", description: "Shiny", image: "badge.png" }] });
    draft.evidence = 0;
    server().LE({
      evidence: [
        { name: "Badge", description: "Shiny", image: "badge.png" },
        { name: "Knife", description: "Sharp", image: "knife.png" },
      ],
    });
    expect(draft.evidence).toBe(0);
    draft.message = "presenting";
    expect(sendIC()).toBe(true);
    expect(outbound.at(-1)).toMatchObject({ evidence_id: 1 });
  });

  test("reconnecting clears an armed evidence item", () => {
    joinAs(0);
    conn.clientSession.send.LE({ evidence: [{ name: "Badge", description: "Shiny", image: "badge.png" }] });
    draft.evidence = 0;
    connect();
    expect(state.evidence).toEqual([]);
    expect(draft.evidence).toBe(-1);
  });

  test("our own echoed message clears the per-message draft", () => {
    joinAs(1);
    Object.assign(draft, { message: "hi", flash: true, shout: ShoutModifier.objection, flip: true });
    conn.clientSession.send.MS({ character: "Edgeworth", emote: "normal", message: "hi", side: Side.pro, char_id: 1 });
    expect(draft).toMatchObject({ message: "", flash: false, shout: "none", flip: true });
  });

  test("other players' messages leave the draft alone", () => {
    joinAs(1);
    draft.message = "typing";
    conn.clientSession.send.MS({ character: "Phoenix", emote: "normal", message: "hey", side: Side.def, char_id: 0 });
    expect(draft.message).toBe("typing");
  });

  test("muted characters are not logged or staged", () => {
    joinAs(1);
    setMuted(0, true);
    conn.clientSession.send.MS({ character: "Phoenix", emote: "normal", message: "spam", side: Side.def, char_id: 0 });
    expect(state.icLog).toHaveLength(0);
    setMuted(0, false);
    expect(state.self.muted).toEqual([]);
  });

  test("simple commands send what the server expects", () => {
    joinAs(1);
    pickCharacter(0);
    changeArea(1);
    changeArea(9);
    sendOOC("/roll");
    expect(outbound.map((p) => p.$header)).toEqual(["CC", "MC", "CT"]);
    expect(outbound[0]).toMatchObject({ char_id: 0, char_password: "none" });
    expect(outbound[1]).toMatchObject({ name: "Courtroom", char_id: 1 });
    expect(state.self.areaId).toBe(1);
  });

  test("OOC goes out under the same name as IC: the showname, else the character's", () => {
    joinAs(1);
    const names = () => outbound.filter((p) => p.$header === "CT").map((p) => p.name);
    setSetting("showname", "");
    setSetting("oocName", "Guest");
    state.self.charId = -1;
    sendOOC("as a spectator");
    state.self.charId = 1;
    sendOOC("as a character");
    setSetting("showname", "Nick");
    sendOOC("with a showname");
    expect(names()).toEqual(["Guest", state.characters[1].name, "Nick"]);
    setSetting("showname", "");
  });

  test("a custom OOC name overrides the IC name, and clearing it falls back", () => {
    joinAs(1);
    const names = () => outbound.filter((p) => p.$header === "CT").map((p) => p.name);
    setSetting("showname", "Nick");
    setSetting("customOocName", "Alex");
    sendOOC("with a custom name");
    state.self.charId = -1;
    sendOOC("as a spectator");
    state.self.charId = 1;
    setSetting("customOocName", "");
    sendOOC("after clearing");
    expect(names()).toEqual(["Alex", "Alex", "Nick"]);
    setSetting("showname", "");
  });

  test("health changes are clamped", () => {
    changeHealth(PenaltyBar.defense, 1);
    conn.clientSession.send.HP({ bar: PenaltyBar.prosecution, value: 0 });
    changeHealth(PenaltyBar.prosecution, -1);
    expect(outbound.map((p) => p.value)).toEqual([10, 0]);
  });
});

describe("log", () => {
  test("callwords highlight the entry and fire an event", () => {
    setSetting("callwords", ["phoenix", " "]);
    let rang = 0;
    const off = on("callword", () => rang++);
    conn.clientSession.send.MS({ character: "Maya", emote: "normal", message: "Nick! PHOENIX!", side: Side.def, char_id: 0 });
    conn.clientSession.send.MS({ character: "Maya", emote: "normal", message: "nothing here", side: Side.def, char_id: 0 });
    off();
    setSetting("callwords", []);
    expect(rang).toBe(1);
    expect(state.icLog.map((e) => e.kind === "message" && e.callword)).toEqual([true, false]);
  });

  test("joining, moving and dropping leave notices", () => {
    receive("SM#Lobby#Courtroom#== Music ==#a.opus#%");
    receive("DONE#%");
    changeArea(1);
    expect(state.icLog.map((e) => e.kind === "notice" && e.text)).toEqual(["Connected", "Moved to Courtroom"]);
  });

  test("with a player list, only the server's report moves us", () => {
    receive("SM#Lobby#Courtroom#Basement#== Music ==#a.opus#%");
    receive("ID#7#akashi#1.0#%");
    server().PR({ id: 7, type: PlayerListUpdate.add });
    receive("DONE#%");
    const notices = () => state.icLog.flatMap((e) => (e.kind === "notice" ? [e.text] : []));

    changeArea(1);
    expect(outbound.at(-1)).toMatchObject({ $header: "MC", name: "Courtroom" });
    expect(state.self.areaId).toBe(0);

    server().PU({ id: 7, type: PlayerDataType.area_id, data: "1" });
    expect(state.self.areaId).toBe(1);

    // Refused: the server never reports a move.
    changeArea(2);
    expect(state.self.areaId).toBe(1);

    // Moved by the server, e.g. by a moderator.
    server().PU({ id: 7, type: PlayerDataType.area_id, data: "2" });
    expect(state.self.areaId).toBe(2);
    expect(notices()).toEqual(["Connected", "Moved to Courtroom", "Moved to Basement"]);
  });

  test("other players' moves don't move us", () => {
    receive("SM#Lobby#Courtroom#== Music ==#a.opus#%");
    receive("ID#7#akashi#1.0#%");
    server().PR({ id: 3, type: PlayerListUpdate.add });
    server().PU({ id: 3, type: PlayerDataType.area_id, data: "1" });
    expect(state.self.areaId).toBe(0);
  });

  test("each character's last showname is remembered, blank included", () => {
    receive("SC#Phoenix#Edgeworth#%");
    const ms = { character: "Edgeworth", emote: "normal", side: Side.pro, char_id: 1 };
    server().MS({ ...ms, showname: "Miles", message: "one" });
    server().MS({ ...ms, showname: "", message: "two" });
    expect(state.spokenShownames[1]).toBe("");
  });

  test("logs survive a reconnect", () => {
    server().CT({ name: "a", message: "before", is_from_server: false });
    connect();
    expect(state.oocLog).toHaveLength(1);
  });

  test("the text export reads like a transcript", () => {
    const at = new Date(2026, 0, 1, 9, 5).getTime();
    const text = icLogAsText(
      [
        { kind: "notice", text: "Connected", time: at },
        { kind: "message", charId: 0, character: "Phoenix", showname: "Nick", message: "~~Hold it!", color: "white", callword: false, time: at },
        { kind: "music", charId: 0, showname: "", track: "trial.opus", looping: true, time: at },
      ],
    ).replace(/\[[^\]]+\]/g, "[t]");
    expect(text).toBe("[t] -- Connected --\n[t] Nick: Hold it!\n[t] Someone played trial.opus (looping)");
  });

  const server = () => conn.clientSession.send;
});

describe("pairing", () => {
  test("pairMentions finds player ids in pairing messages only", () => {
    expect(pairMentions("[12] wants to pair with (#7)")).toEqual([12, 7]);
    expect(pairMentions("id: 3 unpaired")).toEqual([3]);
    expect(pairMentions("[12] said hello")).toBeNull();
  });

  test("pairWith asks the server and sets the partner on the draft", () => {
    receive("SC#Phoenix#Edgeworth#%");
    conn.clientSession.send.PR({ id: 4, type: PlayerListUpdate.add });
    conn.clientSession.send.PU({ id: 4, type: PlayerDataType.char_name, data: "Edgeworth" });
    draft.pair.charId = -1;
    pairWith(4);
    expect(outbound.at(-1)).toMatchObject({ $header: "CT", message: "/pair 4" });
    expect(draft.pair.charId).toBe(1);
  });

  test("unpair asks the server and clears the partner", () => {
    receive("SC#Phoenix#Edgeworth#%");
    conn.clientSession.send.PR({ id: 4, type: PlayerListUpdate.add });
    conn.clientSession.send.PU({ id: 4, type: PlayerDataType.char_name, data: "Edgeworth" });
    pairWith(4);
    unpair();
    expect(outbound.at(-1)).toMatchObject({ $header: "CT", message: "/unpair" });
    expect(draft.pair.charId).toBe(-1);
  });

  test("pairing ends when the partner leaves or switches character", () => {
    receive("SC#Phoenix#Edgeworth#%");
    conn.clientSession.send.PR({ id: 4, type: PlayerListUpdate.add });
    conn.clientSession.send.PU({ id: 4, type: PlayerDataType.char_name, data: "Edgeworth" });
    pairWith(4);
    conn.clientSession.send.PU({ id: 4, type: PlayerDataType.char_name, data: "Phoenix" });
    expect(draft.pair.charId).toBe(-1);
    pairWith(4);
    expect(draft.pair.charId).toBe(0);
    conn.clientSession.send.PR({ id: 4, type: PlayerListUpdate.remove });
    expect(draft.pair.charId).toBe(-1);
  });

  test("a position set by the server becomes our side", () => {
    receive("SP#jud#%");
    expect(state.self.position).toBe(Side.jud);
    expect(draft.side).toBe(Side.jud);
  });
});

test("an empty evidence list sent as LE##% is empty", () => {
  receive("LE##%");
  expect(state.evidence).toEqual([]);
});
