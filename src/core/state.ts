import { reactive } from "@vue/reactivity";
import type { DeskModifier, EmoteModifier, JudgeState, RTAnimation, Side, TextColor } from "aolib-ts";

export type ConnectionStatus =
  | "idle"
  | "connecting"
  | "handshaking"
  | "joined"
  | "disconnected";

export interface Area {
  name: string;
  players: number;
  status: string;
  caseManager: string;
  lock: string;
}

export interface CharacterEntry {
  name: string;
  description: string;
  evidence: string;
  taken: boolean;
}

/** One emote of our character, in button order. */
export interface Emote {
  /** 1-based, as the emotions/buttonN_off files are numbered. */
  index: number;
  label: string;
  preanim: string;
  anim: string;
  modifier: EmoteModifier;
  deskModifier: DeskModifier;
  sfx: string;
  sfxDelay: number;
}

export interface OwnCharacter {
  name: string;
  showname: string;
  side: Side;
  emotes: Emote[];
  /** The char.ini `model` value ("" for sprites). */
  model: string;
  /** A `shinycolors:` character: the sprite grid is hidden in favour of the Live2D tab. */
  live2d: boolean;
}

export interface Evidence {
  name: string;
  description: string;
  image: string;
}

export interface Player {
  id: number;
  name: string;
  charName: string;
  showName: string;
  /** Roster index matching `charName`, or -1. */
  charId: number;
  area: number;
  /**
   * Moderation IPID, delivered by the PI extension to BAN_INFO clients only.
   * Empty for everyone else (and until the server's backfill arrives).
   */
  ipid: string;
}

export type OOCEntry =
  | { kind: "chat"; name: string; message: string; fromServer: boolean; time: number }
  | { kind: "modcall"; message: string; time: number }
  | { kind: "case"; message: string; roles: string[]; time: number };

export type ICEntry =
  | {
      kind: "message";
      charId: number;
      character: string;
      showname: string;
      message: string;
      color: TextColor;
      /** Contains one of our callwords. */
      callword: boolean;
      time: number;
    }
  | { kind: "music"; charId: number; showname: string; track: string; looping: boolean; time: number }
  | { kind: "notice"; text: string; time: number };

export interface Timer {
  visible: boolean;
  running: boolean;
  /** Milliseconds as of `updatedAt`; counts down while running. */
  time: number;
  updatedAt: number;
}

export interface State {
  connection: {
    status: ConnectionStatus;
    /** WebSocket close code of the last disconnect. */
    closeCode: number | null;
    /** Kick/ban reason; reconnecting is refused while set. */
    removal: { kind: "kicked" | "banned"; reason: string } | null;
    /** Whether we ever finished joining; tells "disconnected" from "could not connect". */
    wasJoined: boolean;
    /** Why no connection was attempted (bad link, blocked by the browser); no retry offered. */
    blocked: string | null;
  };
  /** BB warnings from the server, oldest first, until dismissed. */
  alerts: string[];
  server: {
    playerId: number;
    software: string;
    version: string;
    features: string[];
    assetHost: string;
    playerCount: number;
    maxPlayers: number;
    description: string;
    charCount: number;
    evidenceCount: number;
    musicCount: number;
  };
  areas: Area[];
  /**
   * Every area the server has, including rooms folded into collapsed hub
   * entries. Captured from SM/EM before FA replaces the live view, so player
   * area IDs (global indexes) still resolve while a hub is collapsed.
   */
  masterAreas: Area[];
  /** Last non-browse FA view; hub expanders included. */
  areaView: string[];
  /** Hub rooms learned through a temporary browse FA, keyed by hub id. */
  learnedHubRooms: Record<number, string[]>;
  /** Hub id whose browse request is in flight, or null. */
  pendingHubExpand: number | null;
  /**
   * A TP topology snapshot is authoritative for the tree. While true, FA/FL
   * must not overwrite masterAreas/areaView with per-client inference.
   */
  topologyReady: boolean;
  music: string[];
  characters: CharacterEntry[];
  evidence: Evidence[];
  players: Record<number, Player>;
  /** The showname each character last spoke under, by character id; servers don't always report changes. */
  spokenShownames: Record<number, string>;
  oocLog: OOCEntry[];
  icLog: ICEntry[];
  court: {
    background: string;
    hp: { defense: number; prosecution: number };
    testimony: RTAnimation | null;
    timers: Record<number, Timer>;
    music: Record<string, { track: string; looping: boolean }>;
    /** The music channel was stopped locally; the next announced track resumes it. */
    musicStopped: boolean;
  };
  self: {
    charId: number;
    areaId: number;
    /**
     * Character folder we play as instead of the roster entry in `charId`
     * (an iniswap); "" when playing the roster character itself. Outgoing MS
     * carries this folder while `charId` stays our roster slot.
     */
    iniswap: string;
    /** Loaded char.ini data for the active folder, or null while loading / spectating. */
    character: OwnCharacter | null;
    /** Our character's char.ini: still coming, or failed even after retries. */
    characterLoad: "idle" | "loading" | "failed";
    /** Index into `character.emotes`. */
    emoteIndex: number;
    /** Chosen position; "" speaks from the character's own side. */
    position: Side | "";
    /** Position confirmed by the server (SP); null until it sends one. */
    side: Side | null;
    /** JD: whether the judge buttons show; "by_position" means only as judge. */
    judgeControls: JudgeState;
    moderator: boolean;
    /** Characters whose IC messages are hidden locally. */
    muted: number[];
  };
}

/** Log entries kept per log; older ones are dropped. */
export const LOG_LIMIT = 1000;

export function initialState(assetHost = ""): State {
  return {
    connection: { status: "idle", closeCode: null, removal: null, wasJoined: false, blocked: null },
    alerts: [],
    server: {
      playerId: -1,
      software: "",
      version: "",
      features: [],
      assetHost,
      playerCount: 0,
      maxPlayers: 0,
      description: "",
      charCount: 0,
      evidenceCount: 0,
      musicCount: 0,
    },
    areas: [],
    masterAreas: [],
    areaView: [],
    learnedHubRooms: {},
    pendingHubExpand: null,
    topologyReady: false,
    music: [],
    characters: [],
    evidence: [],
    players: {},
    spokenShownames: {},
    oocLog: [],
    icLog: [],
    court: {
      background: "",
      hp: { defense: 10, prosecution: 10 },
      testimony: null,
      timers: {},
      music: {},
      musicStopped: false,
    },
    self: { charId: -1, areaId: 0, iniswap: "", character: null, characterLoad: "idle", emoteIndex: 0, position: "", side: null, judgeControls: "by_position", moderator: false, muted: [] },
  };
}

export const state: State = reactive(initialState());

/** The folder we play as: the active iniswap, else the roster character in our slot. */
export const ownFolderName = () =>
  state.self.iniswap || state.characters[state.self.charId]?.name || "";

/** Clears everything learned from the server, keeping the asset host and the logs. */
export function resetSessionState() {
  const { icLog, oocLog } = state;
  Object.assign(state, initialState(state.server.assetHost), { icLog, oocLog });
}
