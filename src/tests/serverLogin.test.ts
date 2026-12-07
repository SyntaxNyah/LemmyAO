import { beforeEach, describe, expect, test } from "bun:test";
import {
  forgetLogin,
  getSavedLogin,
  getSavedLoginSummary,
  loginCommand,
  loginPromptKind,
  loginStyleFor,
  saveLogin,
  serverKeyFromUrl,
} from "../core/serverLogin";
import { redactLoginWire } from "../core/redact";

beforeEach(() => localStorage.clear());

describe("server login storage", () => {
  test("keys logins by host and never falls back to another server", () => {
    expect(saveLogin("alpha.example:5000", { username: "Ann", password: "alpha-pass", style: "athena" })).toBe(true);

    expect(getSavedLogin("alpha.example:5000")).toMatchObject({ username: "Ann", password: "alpha-pass", style: "athena" });
    expect(getSavedLogin("beta.example:5000")).toBeNull();
    expect(getSavedLogin("alpha.example:5001")).toBeNull();
  });

  test("the settings summary contains no credentials", () => {
    saveLogin("alpha.example:5000", { username: "hunter", password: "hunter2", style: "auto" });
    const summary = getSavedLoginSummary("alpha.example:5000");

    expect(summary).toEqual({ usernameSet: true, passwordSet: true, style: "auto" });
    expect(JSON.stringify(summary)).not.toContain("hunter");
    expect(JSON.stringify(summary)).not.toContain("hunter2");
  });

  test("forget removes only that server's record", () => {
    saveLogin("alpha.example:5000", { username: "Ann", password: "alpha-pass", style: "athena" });
    saveLogin("beta.example:5000", { username: "Bob", password: "beta-pass", style: "kfo" });

    expect(forgetLogin("alpha.example:5000")).toBe(true);
    expect(getSavedLogin("alpha.example:5000")).toBeNull();
    expect(getSavedLogin("beta.example:5000")).toMatchObject({ username: "Bob" });
  });

  test("corrupt storage is ignored instead of throwing", () => {
    localStorage.setItem("serverLogins", "{not json");
    expect(getSavedLogin("alpha.example:5000")).toBeNull();
  });

  test("connection URLs normalize to a lowercased host and port", () => {
    expect(serverKeyFromUrl("wss://Example.COM:8443")).toBe("example.com:8443");
    expect(serverKeyFromUrl("example.com:5000")).toBe("example.com:5000");
    expect(serverKeyFromUrl("")).toBe("");
  });
});

describe("login dialects", () => {
  test("detects the software dialects", () => {
    expect(loginStyleFor("akashi")).toBe("akashi");
    expect(loginStyleFor("Athena 2.9")).toBe("athena");
    expect(loginStyleFor("Nyathena")).toBe("athena");
    expect(loginStyleFor("KFO-Server")).toBe("kfo");
    expect(loginStyleFor("CSDWASASH")).toBe("kfo");
    expect(loginStyleFor("some other server")).toBeNull();
  });

  test("builds single-message commands, requiring a username where needed", () => {
    expect(loginCommand("athena", "Ann", "secret")).toBe("/login Ann secret");
    expect(loginCommand("athena", "  ", "secret")).toBeNull();
    expect(loginCommand("kfo", "", "secret")).toBe("/login secret");
    expect(loginCommand("akashi", "Ann", "secret")).toBe("/login");
  });

  test("recognises the two Akashi prompts", () => {
    expect(loginPromptKind("Entering login prompt.\nPlease enter your username and password.")).toBe("username");
    expect(loginPromptKind("Please enter the server modpass.")).toBe("password");
    expect(loginPromptKind("Welcome back, Ann.")).toBeNull();
  });
});

describe("login log redaction", () => {
  test("hides the password in fanta CT frames", () => {
    const wire = redactLoginWire("CT#Ann#/login Ann secret#%");
    expect(wire).not.toContain("secret");
    expect(wire).toContain("/login");
  });

  test("hides the password in JSON CT frames", () => {
    const wire = redactLoginWire(JSON.stringify({ $header: "CT", name: "Ann", message: "/login Ann secret" }));
    expect(wire).not.toContain("secret");
    expect(wire).toContain("/login");
  });

  test("hides a login mention even later in a JSON message", () => {
    const wire = redactLoginWire(JSON.stringify({ $header: "CT", name: "Ann", message: "hey /login Ann secret" }));
    expect(wire).not.toContain("secret");
  });

  test("leaves ordinary chat alone", () => {
    expect(redactLoginWire("CT#Ann#hello#%")).toBe("CT#Ann#hello#%");
  });

  test("hides credential-only frames while a sensitive send is active", () => {
    expect(redactLoginWire("CT#Ann#Ann secret#%", true)).not.toContain("secret");
  });
});
