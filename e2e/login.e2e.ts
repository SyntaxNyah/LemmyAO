import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { launch, openClient, settle, spectate, startServer, wires, type Server } from "./harness";

let server: Server;
let browser: Browser;

beforeAll(async () => {
  server = await startServer();
  browser = await launch();
});

afterAll(async () => {
  await browser?.close();
  server?.stop();
});

/** The host:port the client will save a login under. */
const loginHost = () => new URL(server.url).host;

const storageFor = (host: string, login: { username: string; password: string; style: string }) => ({
  serverLogins: JSON.stringify({ [host]: login }),
});

const openSettings = async (page: Page) => {
  await page.click('[data-tab="settings"]');
  await page.waitForSelector("[data-login-status]");
};

const waitForLogin = (page: Page) =>
  page.waitForFunction(
    () => document.querySelector("[data-login-status]")?.textContent?.includes("Logged in"),
    { timeout: 15000 },
  );

describe("saved logins", () => {
  test(
    "an Athena-style login is sent on join, redacted in the console and masked in settings",
    async () => {
      const page = await openClient(browser, server, {
        storage: storageFor(loginHost(), { username: "demo", password: "secret", style: "athena" }),
      });
      await spectate(page);

      await page.click('[data-tab="ooc"]');
      await page.waitForFunction(() =>
        document.querySelector('[aria-label="Out-of-character chat"]')?.textContent?.includes("Logged in as moderator."),
      );

      await openSettings(page);
      await waitForLogin(page);

      const sent = wires(page);
      expect(sent).toContain("C: [login packet redacted]");
      expect(sent.some((w) => w.includes("secret"))).toBe(false);

      await page.waitForSelector("[data-login-saved]");
      const masked = await page.$eval("[data-login-saved]", (e) => e.textContent ?? "");
      expect(masked).toContain("***");
      expect(masked).not.toContain("secret");
      expect(masked).not.toContain("demo");
      expect(await page.$('input[autocomplete="new-password"]')).toBeNull();

      const section = await page.$eval("[data-login-status]", (e) => e.closest("section")?.textContent ?? "");
      expect(section).toContain("not encrypted");
      expect(section).toContain("localStorage");
      expect(section).toContain("automatically");
      expect(section).toContain("never sent to");
    },
    30000,
  );

  test(
    "a KFO-style password-only login is sent on join",
    async () => {
      const page = await openClient(browser, server, {
        storage: storageFor(loginHost(), { username: "", password: "secret", style: "kfo" }),
      });
      await spectate(page);
      await openSettings(page);
      await waitForLogin(page);

      expect(wires(page).includes("C: [login packet redacted]")).toBe(true);
      expect(wires(page).some((w) => w.includes("secret"))).toBe(false);
    },
    30000,
  );

  test(
    "the Akashi flow waits for the prompt and hides the credentials it sends",
    async () => {
      const page = await openClient(browser, server, {
        storage: storageFor(loginHost(), { username: "demo", password: "secret", style: "akashi" }),
      });
      await spectate(page);
      await openSettings(page);
      await waitForLogin(page);

      const sent = wires(page);
      const promptAt = sent.findIndex((w) => w.startsWith("S: CT#") && w.includes("username and password"));
      const credentialsAt = sent.indexOf("C: [login packet redacted]");
      expect(promptAt).toBeGreaterThanOrEqual(0);
      expect(credentialsAt).toBeGreaterThan(promptAt);
      expect(sent.some((w) => w.includes("secret"))).toBe(false);
    },
    30000,
  );

  test(
    "the saved login also works over the JSON wire",
    async () => {
      const jsonServer = await startServer({ DEMO_JSON: "1" });
      try {
        const host = new URL(jsonServer.url).host;
        const page = await openClient(browser, jsonServer, {
          storage: storageFor(host, { username: "demo", password: "secret", style: "athena" }),
        });
        await spectate(page);
        await openSettings(page);
        await waitForLogin(page);

        const sent = wires(page);
        expect(sent.some((w) => w.startsWith('C: {"$header":"HI"'))).toBe(true);
        expect(sent.includes("C: [login packet redacted]")).toBe(true);
        expect(sent.some((w) => w.includes("secret"))).toBe(false);
      } finally {
        jsonServer.stop();
      }
    },
    30000,
  );

  test(
    "a login saved for another server is never sent",
    async () => {
      const page = await openClient(browser, server, {
        storage: storageFor("other.example:1", { username: "demo", password: "secret", style: "athena" }),
      });
      await spectate(page);
      await settle(300);

      expect(wires(page).some((w) => w.includes("/login") || w.includes("secret"))).toBe(false);

      await openSettings(page);
      expect(await page.$eval("[data-login-status]", (e) => e.textContent?.trim())).toBe(
        "No login saved for this server.",
      );
      expect(await page.$("[data-login-saved]")).toBeNull();
    },
    30000,
  );
});
