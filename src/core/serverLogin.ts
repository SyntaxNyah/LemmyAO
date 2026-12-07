import { reactive } from "@vue/reactivity";
import { AuthState, type packets } from "aolib-ts";
import { currentConnection, type Connection } from "./connection";
import { sendOOC } from "./commands";
import { on } from "./events";
import { logNotice } from "./log";
import { state } from "./state";

/** How `/login` is spoken on a server. */
export type LoginStyle = "auto" | "athena" | "kfo" | "akashi";
export type ResolvedLoginStyle = Exclude<LoginStyle, "auto">;

export interface SavedLogin {
  username: string;
  password: string;
  style: LoginStyle;
}

/** What the settings UI may see: no credentials, only whether they exist. */
export interface SavedLoginSummary {
  usernameSet: boolean;
  passwordSet: boolean;
  style: LoginStyle;
}

export type LoginState = "idle" | "attempting" | "sent" | "success" | "failed";

/** The last auto-login result, for the settings panel. Contains no credentials. */
export const loginStatus = reactive<{ state: LoginState; detail: string }>({
  state: "idle",
  detail: "",
});

/**
 * One JSON map for every server, keyed by connection host:port. Per-server
 * keys are the isolation boundary: a login saved for one server can never be
 * sent to another one.
 */
const STORAGE_KEY = "serverLogins";

/** How long Akashi gets to answer /login with its prompt before we give up. */
const PROMPT_TIMEOUT_MS = 8000;

const styleValue = (value: unknown): LoginStyle =>
  value === "athena" || value === "kfo" || value === "akashi" ? value : "auto";

function readStorage(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorage(value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, value);
    return true;
  } catch {
    return false;
  }
}

/** `host[:port]` for a ws/wss URL or a bare host, lowercased; "" when unusable. */
export function serverKeyFromUrl(url: string): string {
  const text = url.trim();
  if (!text) return "";
  try {
    return new URL(/^wss?:\/\//i.test(text) ? text : `ws://${text}`).host.toLowerCase();
  } catch {
    return "";
  }
}

/** The server a login would be saved for right now. */
export function currentServerKey(): string {
  const conn = currentConnection();
  const fromConnection = conn ? serverKeyFromUrl(conn.options.url) : "";
  if (fromConnection) return fromConnection;
  if (typeof window === "undefined") return "";
  const params = new URLSearchParams(window.location.search);
  return serverKeyFromUrl(params.get("connect") || params.get("ip") || "");
}

function readAll(): Record<string, SavedLogin> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readStorage() ?? "{}");
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out: Record<string, SavedLogin> = {};
  for (const [host, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const entry = value as Record<string, unknown>;
    const username = typeof entry.username === "string" ? entry.username : "";
    const password = typeof entry.password === "string" ? entry.password : "";
    const key = serverKeyFromUrl(host);
    // A record without a password could never log in; drop it.
    if (!key || !password) continue;
    out[key] = { username, password, style: styleValue(entry.style) };
  }
  return out;
}

export function getSavedLogin(host: string): SavedLogin | null {
  const key = serverKeyFromUrl(host);
  if (!key) return null;
  return readAll()[key] ?? null;
}

/** The masked view the settings panel is allowed to hold. */
export function getSavedLoginSummary(host: string): SavedLoginSummary | null {
  const saved = getSavedLogin(host);
  if (!saved) return null;
  return {
    usernameSet: saved.username !== "",
    passwordSet: saved.password !== "",
    style: saved.style,
  };
}

export function saveLogin(host: string, login: SavedLogin): boolean {
  const key = serverKeyFromUrl(host);
  if (!key || !login.password) return false;
  const all = readAll();
  all[key] = { username: login.username, password: login.password, style: styleValue(login.style) };
  return writeStorage(JSON.stringify(all));
}

export function forgetLogin(host: string): boolean {
  const key = serverKeyFromUrl(host);
  if (!key) return false;
  const all = readAll();
  if (!(key in all)) return true;
  delete all[key];
  return writeStorage(JSON.stringify(all));
}

/** Maps the server's ID software string to the login dialect it speaks. */
export function loginStyleFor(software: string): ResolvedLoginStyle | null {
  const text = software.trim().toLowerCase();
  if (!text) return null;
  if (text.includes("akashi")) return "akashi";
  if (text.includes("athena")) return "athena";
  if (text.includes("kfo") || text.includes("csdwasash")) return "kfo";
  return null;
}

/** The dialect to use for `login`; null when automatic detection can't decide. */
export function resolveLoginStyle(
  login: SavedLogin,
  software = state.server.software,
): ResolvedLoginStyle | null {
  return login.style === "auto" ? loginStyleFor(software) : login.style;
}

/** The first OOC line for a single-message dialect; null when it can't be built safely. */
export function loginCommand(
  style: ResolvedLoginStyle,
  username: string,
  password: string,
): string | null {
  switch (style) {
    case "athena":
      return username.trim() ? `/login ${username.trim()} ${password}` : null;
    case "kfo":
      return `/login ${password}`;
    case "akashi":
      // The credentials follow only after the server opens its prompt.
      return "/login";
  }
}

/**
 * Which Akashi prompt a server message is asking for, if any. Akashi answers
 * `/login` with either "Please enter your username and password." or
 * "Please enter the server modpass.".
 */
export function loginPromptKind(message: string): "username" | "password" | null {
  const text = message.toLowerCase();
  if (text.includes("username") && text.includes("password")) return "username";
  if (text.includes("modpass") || text.includes("mod pass") || text.includes("password")) return "password";
  return null;
}

interface PendingPrompt {
  generation: number;
  conn: Connection;
  username: string;
  password: string;
}

let generation = 0;
let pending: PendingPrompt | null = null;
let promptTimer: ReturnType<typeof setTimeout> | undefined;
let installed = false;

const setStatus = (next: LoginState, detail = "") => {
  loginStatus.state = next;
  loginStatus.detail = detail;
};

function clearPrompt() {
  if (promptTimer !== undefined) clearTimeout(promptTimer);
  promptTimer = undefined;
  pending = null;
}

function cancelAttempt() {
  generation += 1;
  clearPrompt();
}

function sendLogin(conn: Connection, message: string): boolean {
  if (currentConnection() !== conn || state.connection.status !== "joined") return false;
  try {
    sendOOC(message);
    return true;
  } catch (err) {
    // Never include the message here: it may be a credential.
    console.error("[login] could not send a login packet:", err);
    return false;
  }
}

function sendSensitive(conn: Connection, message: string): boolean {
  const end = conn.beginSensitiveSends();
  try {
    return sendLogin(conn, message);
  } finally {
    end();
  }
}

/** Result words these servers use when AUTH is only sent for moderator logins. */
const SUCCESS_MESSAGE = /\b(welcome back|logged in|already logged in|login successful|successfully logged in)\b/i;
const FAILURE_MESSAGE = /\b(incorrect password|invalid password|wrong password|login failed|failed login|invalid username|username or password|too many failed)\b/i;

function handleServerMessage(packet: packets.CTToClient) {
  if (!packet.is_from_server) return;

  if (loginStatus.state === "sent" || loginStatus.state === "attempting") {
    if (SUCCESS_MESSAGE.test(packet.message)) {
      setStatus("success", "Logged in.");
      clearPrompt();
    } else if (FAILURE_MESSAGE.test(packet.message)) {
      setStatus("failed", "The server rejected the login. Check the saved details.");
      logNotice("Login failed. Check Settings → Login.");
      clearPrompt();
    }
  }

  if (!pending) return;
  const kind = loginPromptKind(packet.message);
  if (!kind) return;

  const { username, password, conn, generation: attempt } = pending;
  if (attempt !== generation) {
    clearPrompt();
    return;
  }
  if (kind === "username" && !username.trim()) {
    clearPrompt();
    setStatus("failed", "This server asks for a username, but none is saved for it.");
    return;
  }

  clearPrompt();
  const message = kind === "username" ? `${username.trim()} ${password}` : password;
  if (!sendSensitive(conn, message)) {
    setStatus("failed", "Couldn't send the login; the connection may be closed.");
    return;
  }
  setStatus("sent", "Login details sent to the server.");
}

function handleAuth(authState: packets.AUTH["auth_state"]) {
  if (authState === AuthState.success) {
    setStatus("success", "Logged in.");
    clearPrompt();
    return;
  }
  if (authState === AuthState.failed) {
    if (loginStatus.state === "attempting" || loginStatus.state === "sent") {
      setStatus("failed", "The server rejected the login. Check the saved details.");
      logNotice("Login failed. Check Settings → Login.");
    }
    clearPrompt();
  }
  // Logout needs no auto-login reaction.
}

/**
 * Runs the saved login for the current connection. Called on every join and
 * from the settings panel's "Log in now" button.
 */
export function attemptAutoLogin(): void {
  const conn = currentConnection();
  if (!conn || conn.options.local || state.connection.status !== "joined") return;
  const host = serverKeyFromUrl(conn.options.url);
  if (!host) return;
  const saved = getSavedLogin(host);
  if (!saved) {
    setStatus("idle", "");
    return;
  }
  if (state.self.moderator) {
    setStatus("success", "Already logged in as a moderator.");
    return;
  }

  cancelAttempt();
  const attempt = generation;
  const style = resolveLoginStyle(saved);
  if (!style) {
    setStatus(
      "idle",
      "Saved login not sent: this server's software wasn't recognised. Pick a login style in Settings → Login.",
    );
    return;
  }
  if (style === "athena" && !saved.username.trim()) {
    setStatus("failed", "Saved login not sent: this login style needs a username.");
    return;
  }

  setStatus(
    "attempting",
    style === "akashi" ? "Waiting for the server's login prompt…" : "Sending the saved login…",
  );

  if (style === "akashi") {
    pending = { generation: attempt, conn, username: saved.username, password: saved.password };
    if (!sendLogin(conn, "/login")) {
      clearPrompt();
      setStatus("failed", "Couldn't send the login; the connection may be closed.");
      return;
    }
    promptTimer = setTimeout(() => {
      if (attempt !== generation || !pending) return;
      clearPrompt();
      setStatus("failed", "The server didn't open a login prompt; nothing else was sent.");
      logNotice("Auto-login stopped: the server didn't open a login prompt.");
    }, PROMPT_TIMEOUT_MS);
    return;
  }

  const command = loginCommand(style, saved.username, saved.password);
  if (!command) {
    setStatus("failed", "Saved login not sent: this login style needs a username.");
    return;
  }
  if (!sendSensitive(conn, command)) {
    setStatus("failed", "Couldn't send the login; the connection may be closed.");
    return;
  }
  setStatus(
    "sent",
    style === "kfo"
      ? "Password sent (/login password)."
      : "Username and password sent (/login username password).",
  );
}

/** Wires auto-login into the core events; called once from the client entry. */
export function installAutoLogin() {
  if (installed) return;
  installed = true;
  on("joined", () => {
    attemptAutoLogin();
  });
  on("closed", () => {
    cancelAttempt();
    if (loginStatus.state === "attempting" || loginStatus.state === "sent") setStatus("idle", "");
  });
  on("auth", handleAuth);
  on("ooc", handleServerMessage);
}
