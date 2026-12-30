import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { joinAs, launch, openClient, settle, spectate, startServer, wires, type Server } from "./harness";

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

const loginStorage = (s: Server) => ({
  serverLogins: JSON.stringify({ [new URL(s.url).host]: { username: "demo", password: "secret", style: "athena" } }),
});

/** Opens the Players tab and waits until the panel is the one on screen. */
async function openPlayers(page: Page) {
  await page.click('[data-tab="players"]');
  await page.waitForFunction(() => {
    const panel = document.querySelector('.panel[aria-label="Players"]') as HTMLElement | null;
    return !!panel && panel.style.display !== "none";
  });
}

/** The burger state and the action buttons of a player's row in the Players tab. */
const rowState = (page: Page, name: string) =>
  page.evaluate((n) => {
    const row = [...document.querySelectorAll(".players .player")].find((r) => r.textContent?.includes(n));
    if (!row) return null;
    const burger = row.querySelector("button.burger");
    const buttons = [...row.querySelectorAll("button")]
      .filter((b) => !b.classList.contains("burger"))
      .map((b) => (b.textContent ?? "").trim())
      .filter(Boolean);
    return {
      expanded: burger?.getAttribute("aria-expanded") ?? null,
      label: burger?.getAttribute("aria-label") ?? null,
      buttons,
    };
  }, name);

const clickBurger = (page: Page, name: string) =>
  page.evaluate((n) => {
    const row = [...document.querySelectorAll(".players .player")].find((r) => r.textContent?.includes(n));
    const burger = row?.querySelector("button.burger") as HTMLElement | null;
    if (!burger) throw new Error(`no burger in ${n}'s row`);
    burger.click();
  }, name);

const clickRowButton = (page: Page, name: string, label: string) =>
  page.evaluate(
    (n, text) => {
      const row = [...document.querySelectorAll(".players .player")].find((r) => r.textContent?.includes(n));
      const button = row && [...row.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === text);
      if (!button) throw new Error(`no ${text} button in ${n}'s row`);
      (button as HTMLElement).click();
    },
    name,
    label,
  );

const waitForRow = (page: Page, name: string) =>
  page.waitForFunction(
    (n) => [...document.querySelectorAll(".players .player")].some((r) => r.textContent?.includes(n)),
    {},
    name,
  );

describe("player actions menu", () => {
  test("pairing sits behind the burger and flips to Unpair", async () => {
    const speaker = await openClient(browser, server);
    const listener = await openClient(browser, server);
    await joinAs(speaker, "Phoenix");
    await spectate(listener);
    await openPlayers(listener);
    await waitForRow(listener, "Phoenix");
    await settle(150);

    // Closed: the row shows only the burger, no action buttons.
    expect(await rowState(listener, "Phoenix")).toEqual({
      expanded: "false",
      label: "Actions for Phoenix",
      buttons: [],
    });

    await clickBurger(listener, "Phoenix");
    await listener.waitForFunction(() =>
      [...document.querySelectorAll(".players .player button")].some((b) => b.textContent?.trim() === "Pair"),
    );
    expect(await rowState(listener, "Phoenix")).toMatchObject({ expanded: "true", buttons: ["Pair"] });

    await clickRowButton(listener, "Phoenix", "Pair");
    await listener.waitForFunction(() => !document.querySelector(".players .menu-panel"));
    expect(wires(listener).some((w) => w.startsWith("C: CT#") && w.includes("/pair "))).toBe(true);

    // Reopening shows the armed pair can be cancelled.
    await clickBurger(listener, "Phoenix");
    await listener.waitForFunction(() =>
      [...document.querySelectorAll(".players .player button")].some((b) => b.textContent?.trim() === "Unpair"),
    );
    await clickRowButton(listener, "Phoenix", "Unpair");
    await listener.waitForFunction(() => !document.querySelector(".players .menu-panel"));
    expect(wires(listener).some((w) => w.startsWith("C: CT#") && w.includes("/unpair"))).toBe(true);
  });

  test("only one player's menu is open at a time", async () => {
    const a = await openClient(browser, server);
    const b = await openClient(browser, server);
    const listener = await openClient(browser, server);
    await joinAs(a, "Phoenix");
    await joinAs(b, "Edgeworth");
    await spectate(listener);
    await openPlayers(listener);
    await waitForRow(listener, "Phoenix");
    await waitForRow(listener, "Edgeworth");

    await clickBurger(listener, "Phoenix");
    await clickBurger(listener, "Edgeworth");
    expect(await rowState(listener, "Phoenix")).toMatchObject({ expanded: "false" });
    expect(await rowState(listener, "Edgeworth")).toMatchObject({ expanded: "true" });
    expect(await listener.$$eval(".players .menu-panel", (els) => els.length)).toBe(1);
  });

  test("moderator kick and ban live in the burger too", async () => {
    const mod = await openClient(browser, server, { storage: loginStorage(server) });
    const speaker = await openClient(browser, server);
    await spectate(mod);
    await mod.click('[data-tab="ooc"]');
    await mod.waitForFunction(() =>
      document.querySelector('[aria-label="Out-of-character chat"]')?.textContent?.includes("Logged in as moderator."),
    );
    await joinAs(speaker, "Phoenix");
    await openPlayers(mod);
    await waitForRow(mod, "Phoenix");
    await settle(150);

    expect(await rowState(mod, "Phoenix")).toMatchObject({ expanded: "false", buttons: [] });

    await clickBurger(mod, "Phoenix");
    await mod.waitForFunction(() =>
      [...document.querySelectorAll(".players .player button")].some((b) => b.textContent?.trim() === "Kick"),
    );
    expect((await rowState(mod, "Phoenix"))?.buttons).toEqual(["Pair", "Kick", "Ban"]);

    await clickRowButton(mod, "Phoenix", "Kick");
    await mod.waitForSelector('.players .moderate input[placeholder="Kick reason"]');
    expect(await mod.$(".players .menu-panel")).toBeNull();
    expect(wires(mod).some((w) => w.startsWith("C: MA#"))).toBe(false);
  });

  test("a moderator's IPID stays a short single line on a phone", async () => {
    const jsonServer = await startServer({ DEMO_JSON: "1" });
    try {
      const mod = await openClient(browser, jsonServer, {
        viewport: { width: 390, height: 844, isMobile: true, hasTouch: true },
        storage: loginStorage(jsonServer),
      });
      const speaker = await openClient(browser, jsonServer);
      await spectate(mod);
      await mod.click('[data-tab="ooc"]');
      await mod.waitForFunction(() =>
        document.querySelector('[aria-label="Out-of-character chat"]')?.textContent?.includes("Logged in as moderator."),
      );
      await joinAs(speaker, "Edgeworth");
      await openPlayers(mod);
      await mod.waitForFunction(() => {
        const row = [...document.querySelectorAll(".players .player")].find((r) => r.textContent?.includes("Edgeworth"));
        return /IPID: [0-9a-f]/.test(row?.querySelector(".ipid")?.textContent ?? "");
      });

      const ipid = await mod.evaluate(() => {
        const row = [...document.querySelectorAll(".players .player")].find((r) => r.textContent?.includes("Edgeworth"));
        const el = row?.querySelector(".ipid") as HTMLElement | null;
        return el ? { text: el.textContent?.trim(), title: el.getAttribute("title"), lines: el.getClientRects().length } : null;
      });
      expect(ipid?.text).toMatch(/^IPID: [0-9a-f]{10}…$/);
      expect(ipid?.title).toMatch(/^IPID: [0-9a-f]{64}$/);
      expect(ipid?.lines).toBe(1);
    } finally {
      jsonServer.stop();
    }
  }, 30000);
});
