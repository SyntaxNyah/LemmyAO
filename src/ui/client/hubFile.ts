import type { packets } from "aolib-ts";
import { sendOOC } from "../../core/commands";
import { on } from "../../core/events";
import { state } from "../../core/state";

/**
 * Nyathena hub layout files. One JSON document describes a hub's content — its
 * name, description, music list and hidden-counts flag, and every room's name,
 * background, doc, description, motd, evidence mode and evidence. The same
 * document is what `/hub save` packs into a `HUB1.…` code and what
 * `/hub import` accepts, either pasted in OOC or linked from a CDN host.
 */

/** Marks a Nyathena hub config code: HUB1.<base64url(JSON)>. */
export const HUB_CODE_PREFIX = "HUB1.";
export const HUB_FILE_VERSION = 1;
/** An inbound AO2 chat packet is capped at 64 KiB; keep the command well under it. */
export const MAX_HUB_IMPORT_BYTES = 60 * 1024;
/** How long an export waits for the server's code message. */
export const HUB_EXPORT_TIMEOUT_MS = 5000;

export interface HubEvidence {
  name: string;
  description?: string;
  image?: string;
}

export interface HubRoom {
  name: string;
  bg?: string;
  doc?: string;
  description?: string;
  motd?: string;
  evi_mode?: string;
  evidence?: HubEvidence[];
}

export interface HubFile {
  v: number;
  name?: string;
  description?: string;
  hide_counts?: boolean;
  replace_music?: boolean;
  music?: string[];
  rooms: HubRoom[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads and checks a hub config JSON document. Throws messages safe to show. */
export function hubFileFromText(text: string): HubFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (!isRecord(parsed)) throw new Error("That file doesn't contain a hub config.");
  const version = Number(parsed.v);
  if (!Number.isFinite(version) || version < 1) {
    throw new Error("That file doesn't contain a Nyathena hub config.");
  }
  if (version > HUB_FILE_VERSION) {
    throw new Error("That hub config was made by a newer version of Nyathena.");
  }
  if (!Array.isArray(parsed.rooms) || parsed.rooms.length === 0) {
    throw new Error("That hub config has no rooms.");
  }
  return parsed as unknown as HubFile;
}

/** The compact one-line JSON — the exact bytes the server serves for a link. */
export function hubFileText(file: HubFile): string {
  return JSON.stringify(file);
}

/** A safe download name for the hub: "Movie Studio 3 Hub" → "movie-studio-3-hub.json". */
export function hubFileName(file: Pick<HubFile, "name">): string {
  const slug = (file.name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 64)
    .replace(/^-+|-+$/g, "");
  return `${slug || "hub"}.json`;
}

function base64UrlBytes(text: string): Uint8Array<ArrayBuffer> {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const isGzip = (bytes: Uint8Array) => bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser can't unpack that hub config code — use /hub save link instead.");
  }
  // A Response body is the stream source: no Blob needed, so a stubbed Blob
  // elsewhere in the page cannot break decoding.
  const body = new Response(bytes).body;
  if (!body) throw new Error("The hub config code is damaged or incomplete.");
  const stream = body.pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Decodes a HUB1.… code: base64url JSON, gzip-compressed when the server packed it that way. */
export async function decodeHubCode(code: string): Promise<HubFile> {
  const trimmed = code.trim();
  if (!trimmed.startsWith(HUB_CODE_PREFIX)) throw new Error("That isn't a hub config code.");
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = base64UrlBytes(trimmed.slice(HUB_CODE_PREFIX.length));
  } catch {
    throw new Error("The hub config code is damaged or incomplete.");
  }
  if (isGzip(bytes)) {
    try {
      bytes = await gunzip(bytes);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("This browser")) throw error;
      throw new Error("The hub config code is damaged or incomplete.");
    }
  }
  return hubFileFromText(new TextDecoder().decode(bytes));
}

/** UTF-8 bytes the AO2 chat escape (escapeFanta) turns `text` into on the wire. */
function wireBytes(text: string): number {
  const escaped = text
    .replaceAll("#", "<num>")
    .replaceAll("&", "<and>")
    .replaceAll("%", "<percent>")
    .replaceAll("$", "<dollar>");
  return new TextEncoder().encode(escaped).length;
}

/**
 * The `/hub import` command for a hub config file. Accepts pretty or compact
 * JSON and sends the compact one-line form. Throws a readable error when the
 * JSON would not fit one chat message — the caller should use a link instead.
 */
export function hubImportCommand(text: string): string {
  const file = hubFileFromText(text);
  const compact = hubFileText(file);
  const command = `/hub import ${compact}`;
  // Packet overhead: "CT#" + field separators + a worst-case escaped OOC name.
  const packetBytes = wireBytes(command) + 6 + 30 * 5;
  if (packetBytes > MAX_HUB_IMPORT_BYTES) {
    const kb = Math.ceil(wireBytes(compact) / 1024);
    throw new Error(
      `That hub config is too big to paste in chat (${kb} KB). Upload the file to Discord or Catbox and run /hub import <link> instead.`,
    );
  }
  return command;
}

/** Whether `name` is a connected player's OOC name (so their OOC line is not the server talking). */
function isPlayerOocName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (!lower) return false;
  return Object.values(state.players).some((player) => player.name.trim().toLowerCase() === lower);
}

interface PendingExport {
  timer: ReturnType<typeof setTimeout>;
  serverLine: string;
  off: () => void;
}

let pendingExport: PendingExport | null = null;

function clearPendingExport() {
  if (!pendingExport) return;
  clearTimeout(pendingExport.timer);
  pendingExport.off();
  pendingExport = null;
}

/**
 * Asks the server for the hub config (/hub save) and decodes the HUB1.… code it
 * replies with. The reply arrives as a server OOC line; the first line starting
 * with HUB1 while the request is pending is taken as the answer. When no code
 * arrives (not in a hub, not the hub's GM, hubs disabled) the rejection carries
 * the server's own refusal text if it sent one.
 */
export function requestHubExport(timeoutMs = HUB_EXPORT_TIMEOUT_MS): Promise<HubFile> {
  if (pendingExport) return Promise.reject(new Error("A hub export is already in progress."));
  return new Promise<HubFile>((resolve, reject) => {
    const off = on("ooc", (packet: packets.CTToClient) => {
      if (!pendingExport) return;
      const line = packet.message.trim();
      if (line.startsWith(HUB_CODE_PREFIX)) {
        clearPendingExport();
        decodeHubCode(line).then(resolve, reject);
        return;
      }
      // Keep the server's refusal text for the timeout message; player chatter is ignored.
      if (packet.is_from_server || !isPlayerOocName(packet.name)) pendingExport.serverLine = line;
    });
    const timer = setTimeout(() => {
      const serverLine = pendingExport?.serverLine ?? "";
      clearPendingExport();
      reject(
        new Error(
          serverLine || "The server didn't send a hub config code — stand in your hub as its GM (or be a moderator) and try again.",
        ),
      );
    }, timeoutMs);
    pendingExport = { timer, serverLine: "", off };
    try {
      sendOOC("/hub save");
    } catch (error) {
      clearPendingExport();
      reject(error instanceof Error ? error : new Error("Not connected."));
    }
  });
}
