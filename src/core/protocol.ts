import {
  AreaUpdateType,
  AuthState,
  CharAvailability,
  PenaltyBar,
  PlayerDataType,
  PlayerListUpdate,
  RTAnimation,
  TimerCommand,
  type packets,
} from "aolib-ts";
import type { Connection } from "./connection";
import { state, type Area, type Player } from "./state";
import { logIC, logNotice, logOOC, matchesCallword } from "./log";
import { settings } from "./settings";
import { emit } from "./events";
import { setAssetHost } from "./assetHost";
import { loadOwnCharacter, setPosition } from "./character";
import { HUB_BACK_ENTRY, isHubEntry, parseHubEntry } from "./areaTree";

type S2C = packets.S2COutputs;

export type CoreHandlers = {
  [H in keyof S2C]?: (packet: S2C[H]) => void;
};

const AUDIO_EXTENSIONS = [".wav", ".mp3", ".ogg", ".opus"];
export const isAudio = (name: string) => AUDIO_EXTENSIONS.some((ext) => name.endsWith(ext));

const newArea = (name: string): Area => ({
  name,
  players: 0,
  status: "IDLE",
  caseManager: "",
  lock: "FREE",
});

/**
 * After a hub browse teaches us its rooms, make sure the global master list
 * has them. SM normally already does; when a server only sent the collapsed
 * FA, replace the expander entry with the rooms so global player indexes stay
 * usable. If a real SM is present but genuinely lacks the rooms (a room added
 * after joining), leave it alone rather than corrupting the index mapping.
 */
function mergeLearnedHubRooms(hubId: number, rooms: string[]) {
  if (!rooms.length) return;
  const missing = rooms.some((name) => !state.masterAreas.some((area) => area.name === name));
  if (!missing) return;

  const existing = new Map(state.masterAreas.map((area) => [area.name, area]));
  const roomAreas = rooms.map((name) => existing.get(name) ?? newArea(name));
  const entry = state.areaView.find((name) => parseHubEntry(name)?.id === hubId);
  const at = entry ? state.masterAreas.findIndex((area) => area.name === entry) : -1;

  if (at >= 0) {
    state.masterAreas.splice(at, 1, ...roomAreas);
    return;
  }
  if (state.masterAreas.length) return;

  // No SM and no fallback entry: rebuild from the collapsed view if possible.
  const rebuilt: Area[] = [];
  for (const name of state.areaView) {
    if (parseHubEntry(name)?.id === hubId) rebuilt.push(...roomAreas);
    else rebuilt.push(existing.get(name) ?? newArea(name));
  }
  if (rebuilt.length) state.masterAreas = rebuilt;
}

/**
 * SM/EM carry areas and music in one list: areas first, then music from the
 * first audio file on. The entry right before that first file is a music
 * category header, not an area.
 */
export function appendAreasAndMusic(names: string[]) {
  for (const name of names) {
    if (!name) continue;
    if (state.music.length > 0) {
      state.music.push(name);
    } else if (isAudio(name)) {
      const header = state.areas.pop();
      if (header) state.music.push(header.name);
      state.music.push(name);
    } else {
      state.areas.push(newArea(name));
    }
  }
}

const charIdByName = (name: string) => {
  const lower = name.toLowerCase();
  return state.characters.findIndex((c) => c?.name.toLowerCase() === lower);
};

const PLAYER_FIELDS: Record<PlayerDataType, (p: Player, value: string) => void> = {
  [PlayerDataType.ooc_name]: (p, v) => (p.name = v),
  [PlayerDataType.char_name]: (p, v) => {
    p.charName = v;
    p.charId = charIdByName(v);
  },
  [PlayerDataType.showname]: (p, v) => (p.showName = v),
  [PlayerDataType.area_id]: (p, v) => (p.area = Number(v)),
  // Moderation IPID; sent only to moderators, and an empty one never clears a
  // known IPID.
  [PlayerDataType.ipid]: (p, v) => {
    if (v) p.ipid = v;
  },
};

const CASE_ROLES = [
  ["need_def", "Defense"],
  ["need_pro", "Prosecution"],
  ["need_judge", "Judge"],
  ["need_jury", "Jury"],
  ["need_steno", "Stenographer"],
] as const;

let lastICMessage: string | null = null;
let lastICMessageAt = 0;
let lastICMessageChar = -1;
/** Immediate echo twins are dropped; a later deliberate repeat is not. */
const IC_DUPLICATE_WINDOW_MS = 500;

const AREA_FIELDS: Partial<Record<AreaUpdateType, (area: Area, value: string) => void>> = {
  [AreaUpdateType.player_count]: (a, v) => (a.players = Number(v)),
  [AreaUpdateType.status]: (a, v) => (a.status = v),
  [AreaUpdateType.case_manager]: (a, v) => (a.caseManager = v),
  [AreaUpdateType.locked]: (a, v) => (a.lock = v),
};

/** State updates and protocol replies for server packets. Rendering lives elsewhere. */
export function coreHandlers(conn: Connection): CoreHandlers {
  const send = () => conn.server.send;
  lastICMessage = null;
  lastICMessageAt = 0;
  lastICMessageChar = -1;

  return {
    decryptor: () => conn.hello(),

    ID: (p) => {
      state.server.playerId = p.player_id;
      state.server.software = p.software;
      state.server.version = p.version;
      send().ID({ software: conn.options.software, version: conn.options.version });
    },

    PN: (p) => {
      state.server.playerCount = p.player_count;
      state.server.maxPlayers = p.max_players;
      state.server.description = p.server_description;
      send().askchaa({});
    },

    FL: (p) => {
      state.server.features = [...p.features];
      // ARUP returning means no multi-room hubs remain server-wide; drop a
      // stale collapsed hub view even before the follow-up FA arrives.
      if (!state.topologyReady && p.features.includes("arup") && state.areaView.some(isHubEntry)) {
        // Do not copy a temporary browse FA (back entry first) over the view;
        // the follow-up FA will restore the real list.
        if (state.areas[0]?.name !== HUB_BACK_ENTRY) {
          state.areaView = state.areas.map((area) => area.name);
        }
      }
      // aolib models FL as server-to-client only, so advertise our own
      // features as a raw frame. JSON servers gate GP on JSON mode instead.
      conn.sendRaw("FL#grouppair#%");
    },

    ASS: (p) => {
      if (p.asset_url !== "None") setAssetHost(p.asset_url);
    },

    SI: (p) => {
      state.server.charCount = p.char_count;
      state.server.evidenceCount = p.evi_count;
      state.server.musicCount = p.mus_count;
      send().RC({});
    },

    SC: (p) => {
      state.characters = p.char_data.map((c) => ({
        name: c.name,
        description: c.desc ?? "",
        evidence: c.evidence ?? "",
        taken: false,
      }));
      send().RM({});
    },

    CI: (p) => {
      for (const { index, data } of p.entries) {
        const [name = "", description = "", , evidence = ""] = data.split("&");
        state.characters[index] = { name, description, evidence, taken: false };
      }
    },

    CharsCheck: (p) => {
      state.characters.forEach((c, i) => {
        if (p.taken[i] === CharAvailability.taken) c.taken = true;
        else if (p.taken[i] === CharAvailability.free) c.taken = false;
      });
    },

    SM: (p) => {
      state.areas = [];
      state.music = [];
      state.learnedHubRooms = {};
      state.pendingHubExpand = null;
      state.topologyReady = false;
      appendAreasAndMusic(p.music_list.map((m) => m.name));
      // SM carries the full global area list, including rooms hidden inside
      // collapsed hub entries. Keep it before FA replaces the live view.
      state.masterAreas = state.areas.map((area) => ({ ...area }));
      state.areaView = state.areas.map((area) => area.name);
      send().RD({});
    },

    EM: (p) => {
      if (p.batch_index === 0) {
        state.areas = [];
        state.music = [];
        state.learnedHubRooms = {};
        state.pendingHubExpand = null;
        state.topologyReady = false;
      }
      appendAreasAndMusic(p.entries.map((e) => e.name));
      state.masterAreas = state.areas.map((area) => ({ ...area }));
      state.areaView = state.areas.map((area) => area.name);
    },

    FM: (p) => {
      state.music = p.music_list.map((m) => m.name).filter(Boolean);
    },

    FA: (p) => {
      const names = p.areas;

      // A hub browse view is temporary: cache its rooms for the tree, then
      // ask the server to restore the normal list. It must never replace the
      // root view used to build the tree.
      if (names[0] === HUB_BACK_ENTRY) {
        const hubId = state.pendingHubExpand;
        if (hubId !== null) {
          state.learnedHubRooms[hubId] = names.slice(1);
          if (!state.topologyReady) mergeLearnedHubRooms(hubId, names.slice(1));
          state.pendingHubExpand = null;
          conn.server.send.MC({ name: HUB_BACK_ENTRY, char_id: state.self.charId });
        }
        state.areas = p.areas.map(newArea);
        return;
      }

      // Any normal FA means no browse response is still outstanding.
      state.pendingHubExpand = null;

      // First FA after SM: state.areas is still the full SM list. Capture it
      // when the SM handler did not run (some servers only send FA).
      if (!state.masterAreas.length && state.areas.length) {
        state.masterAreas = state.areas.map((area) => ({ ...area }));
      }

      state.areas = p.areas.map(newArea);

      // TP already supplied the authoritative master/view; this FA is only
      // the per-client presentation (expanded inside a hub, or a browse list).
      if (state.topologyReady) return;

      const hasHub = names.some(isHubEntry);
      const treeMode = state.areaView.some(isHubEntry);
      const arup = state.server.features.includes("arup");

      // While a player stands inside a hub, FA is the expanded flat room
      // list. Keep the last collapsed view so hub grouping survives.
      if (hasHub || !treeMode || arup) {
        state.areaView = names;
      }

      if (!hasHub && (!treeMode || arup)) {
        // Flat server, or every multi-room hub is gone: the live FA is the
        // global list again, so keep names and master in sync (renames too).
        state.masterAreas = p.areas.map(newArea);
      } else if (!state.masterAreas.length) {
        // No SM was available. Use the collapsed FA as a fallback; expanding
        // a hub learns its rooms through the browse path above.
        state.masterAreas = p.areas.map(newArea);
      }
    },

    ARUP: (p) => {
      const apply = AREA_FIELDS[p.update_type];
      if (!apply) return;
      p.update_data.forEach((value, i) => {
        // Servers may send ARUP before the area list.
        if (state.areas[i]) apply(state.areas[i], String(value));
      });
    },

    PV: (p) => {
      state.self.charId = p.char_id;
      loadOwnCharacter(p.char_id);
    },

    DONE: () => {
      if (!state.connection.wasJoined) logNotice("Connected");
      state.connection.status = "joined";
      state.connection.wasJoined = true;
      emit("joined");
    },

    LE: (p) => {
      // "LE##%" (empty list from some servers) decodes as one blank item.
      const blank = p.evidence.length === 1 && !p.evidence[0].name && !p.evidence[0].image;
      state.evidence = blank ? [] : p.evidence.map((e) => ({ ...e }));
    },

    EI: (p) => {
      state.evidence[p.id] = { ...p.details };
    },

    PR: (p) => {
      if (p.type === PlayerListUpdate.add) {
        state.players[p.id] = { id: p.id, name: "", charName: "", showName: "", charId: -1, area: 0, ipid: "" };
      } else if (p.type === PlayerListUpdate.remove) {
        delete state.players[p.id];
      }
    },

    PU: (p) => {
      const player = state.players[p.id];
      if (!player) return;
      PLAYER_FIELDS[p.type]?.(player, p.data);
      // AO has no "you moved" packet; our own roster entry is the server's word on where we are.
      if (p.id === state.server.playerId && p.type === PlayerDataType.area_id && player.area !== state.self.areaId) {
        state.self.areaId = player.area;
        const name = state.masterAreas[player.area]?.name ?? state.areas[player.area]?.name;
        if (name && state.connection.status === "joined") logNotice(`Moved to ${name}`);
      }
    },

    CT: (p) => {
      logOOC({
        kind: "chat",
        name: p.name,
        message: p.message,
        fromServer: p.is_from_server,
        time: Date.now(),
      });
      emit("ooc", p);
    },

    ZZ: (p) => {
      logOOC({ kind: "modcall", message: p.reason, time: Date.now() });
      emit("modcall", p.reason);
    },

    CASEA: (p) => {
      const roles = CASE_ROLES.filter(([key]) => p[key]).map(([, label]) => label);
      logOOC({ kind: "case", message: p.message, roles, time: Date.now() });
    },

    MS: (p) => {
      // Servers echo a message to everyone, sometimes more than once. Keep a
      // short window so two deliberately repeated split parts still play.
      const now = Date.now();
      if (
        p.message === lastICMessage &&
        p.char_id === lastICMessageChar &&
        now - lastICMessageAt < IC_DUPLICATE_WINDOW_MS
      ) {
        return;
      }
      lastICMessage = p.message;
      lastICMessageAt = now;
      lastICMessageChar = p.char_id;
      state.spokenShownames[p.char_id] = p.showname;
      if (state.self.muted.includes(p.char_id)) return;
      const callword = matchesCallword(p.message, settings.callwords);
      logIC({
        kind: "message",
        charId: p.char_id,
        character: p.character,
        showname: p.showname,
        message: p.message,
        color: p.text_color,
        callword,
        time: Date.now(),
      });
      emit("icMessage", p);
      if (callword) emit("callword");
    },

    MC: (p) => {
      state.court.music[p.channel] = { track: p.name, looping: p.looping };
      emit("music", p);
      logIC({
        kind: "music",
        charId: p.char_id,
        showname: p.showname,
        track: p.name,
        looping: p.looping,
        time: Date.now(),
      });
    },

    RMC: (p) => {
      emit("musicSeek", parseFloat(p.to_time));
    },

    BN: (p) => {
      state.court.background = p.background;
      emit("background", p.background);
    },

    HP: (p) => {
      const bar = p.bar === PenaltyBar.defense ? "defense" : "prosecution";
      state.court.hp[bar] = p.value;
    },

    RT: (p) => {
      state.court.testimony = p.animation === RTAnimation.end_animation ? null : p.animation;
      emit("testimony", p.animation);
    },

    TI: (p) => {
      const timer = (state.court.timers[p.timer_id] ??= {
        visible: false,
        running: false,
        time: 0,
        updatedAt: 0,
      });
      switch (p.command) {
        case TimerCommand.start:
        case TimerCommand.pause:
          timer.running = p.command === TimerCommand.start;
          timer.time = p.time;
          timer.updatedAt = Date.now();
          break;
        case TimerCommand.show:
          timer.visible = true;
          break;
        case TimerCommand.hide:
          timer.visible = false;
          break;
      }
    },

    SP: (p) => {
      state.self.side = p.side;
      setPosition(p.side);
    },

    JD: (p) => {
      state.self.judgeControls = p.state;
    },

    AUTH: (p) => {
      state.self.moderator = p.auth_state === AuthState.success;
      emit("auth", p.auth_state);
    },

    BB: (p) => {
      state.alerts.push(p.message);
    },

    BD: (p) => {
      state.connection.removal = { kind: "banned", reason: p.reason };
    },
    KB: (p) => {
      state.connection.removal = { kind: "banned", reason: p.reason };
    },
    KK: (p) => {
      state.connection.removal = { kind: "kicked", reason: p.reason };
    },
  };
}
