/**
 * Debug-log redaction for login frames.
 *
 * AO logins travel as OOC `CT` messages. The password must never reach the
 * browser console (or a pasted verbose log), in either wire format.
 */

/** Replaces a frame whose whole contents are credentials. */
const HIDDEN = "[login packet redacted]";

const LOGIN_COMMAND = /\/login\b/i;

function redactJson(wire: string): string {
  try {
    const packet = JSON.parse(wire) as { $header?: unknown; message?: unknown };
    if (packet?.$header !== "CT" || typeof packet.message !== "string") return wire;
    if (!LOGIN_COMMAND.test(packet.message)) return wire;
    packet.message = packet.message.replace(/(\/login\b).*$/i, "$1 ***");
    return JSON.stringify(packet);
  } catch {
    return wire;
  }
}

function redactFanta(wire: string): string {
  if (!wire.startsWith("CT#") || !LOGIN_COMMAND.test(wire)) return wire;
  // CT#<name>#<message>[#<flags>]#% — the message field has no raw '#'.
  return wire.replace(/(\/login\b)[^#]*/, "$1 ***");
}

/**
 * `sensitive` marks frames the caller knows are credentials (for example the
 * bare `username password` line of Akashi's login prompt); their contents are
 * dropped entirely instead of pattern-matched.
 */
export function redactLoginWire(wire: string, sensitive = false): string {
  if (sensitive) return HIDDEN;
  return wire.trimStart().startsWith("{") ? redactJson(wire) : redactFanta(wire);
}
