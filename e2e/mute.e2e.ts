import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { joinAs, launch, openClient, settle, spectate, startServer, type Server } from "./harness";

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

const icLogHas = (page: Page, text: string) =>
  page.evaluate((t) => document.querySelector('[aria-label="In-character log"]')?.textContent?.includes(t) ?? false, text);

/** Opens Settings and picks the given character in the mute combobox. */
async function muteCharacter(page: Page, name: string) {
  await page.click('[data-tab="settings"]');
  await page.waitForSelector('.panel[aria-label="Settings"] [role="combobox"][aria-label="Characters to mute"]', { visible: true });
  await page.click('[role="combobox"][aria-label="Characters to mute"]');
  await page.type('[role="combobox"][aria-label="Characters to mute"]', name);
  await page.waitForFunction((n) => {
    const list = document.querySelector('[role="listbox"][aria-label="Characters to mute"]');
    return [...(list?.querySelectorAll("li") ?? [])].some((li) => li.textContent?.includes(n));
  }, {}, name);
  await page.evaluate((n) => {
    const items = [...document.querySelectorAll('[role="listbox"][aria-label="Characters to mute"] li')];
    (items.find((li) => li.textContent?.includes(n)) as HTMLElement).click();
  }, name);
}

describe("character mute", () => {
  test("the character mute list lives in Settings, not IC Options", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    const icOptionsHasMute = await page.evaluate(() => {
      const panel = document.querySelector('.panel[aria-label="IC Options"]');
      if (!panel) return true;
      const control = panel.querySelector('[aria-label="Characters to mute"]');
      const heading = [...panel.querySelectorAll("h3")].some((h) => h.textContent?.trim() === "Mute");
      return control !== null || heading;
    });
    expect(icOptionsHasMute).toBe(false);

    await page.click('[data-tab="settings"]');
    await page.waitForSelector('.panel[aria-label="Settings"] [role="combobox"][aria-label="Characters to mute"]', { visible: true });
  });

  test("muting a character in Settings hides their IC messages until the chip unmutes", async () => {
    const listener = await openClient(browser, server);
    const speaker = await openClient(browser, server);
    await spectate(listener);
    await joinAs(speaker, "Edgeworth");

    await muteCharacter(listener, "Edgeworth");
    await listener.waitForFunction(() =>
      [...document.querySelectorAll('[aria-label="Muted characters"] button')].some((b) => b.textContent?.includes("Edgeworth")),
    );

    await speaker.type("#client_inputbox", "muted line");
    await speaker.keyboard.press("Enter");
    await speaker.waitForFunction(() => document.querySelector('[aria-label="In-character log"]')?.textContent?.includes("muted line"));
    await settle(300);
    expect(await icLogHas(listener, "muted line")).toBe(false);

    await listener.evaluate(() => {
      const chip = [...document.querySelectorAll('[aria-label="Muted characters"] button')].find((b) =>
        b.textContent?.includes("Edgeworth"),
      );
      (chip as HTMLElement).click();
    });
    await listener.waitForFunction(() => !document.querySelector('[aria-label="Muted characters"]'));

    await speaker.type("#client_inputbox", "unmuted line");
    await speaker.keyboard.press("Enter");
    await listener.waitForFunction(() => document.querySelector('[aria-label="In-character log"]')?.textContent?.includes("unmuted line"));
  });
});
