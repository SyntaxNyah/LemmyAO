import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { launch, openClient, panelsOnSlots, rect, settle, showTab, spectate, startServer, type Server } from "./harness";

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

const phone = (width: number, height: number) => ({ width, height, isMobile: true, hasTouch: true });

async function onPhone(): Promise<Page> {
  const page = await openClient(browser, server, { viewport: phone(390, 844) });
  await spectate(page);
  return page;
}

const layoutOf = (page: Page) => page.$eval(".shell", (s) => (s.classList.contains("landscape") ? "landscape" : "portrait"));
const selectedTab = (page: Page) => page.$eval('[role="tab"][aria-selected="true"]', (t) => t.getAttribute("data-tab"));
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);

describe("phone", () => {
  test("portrait keeps the viewport and message bar on top, and every other tab in one strip", async () => {
    const page = await onPhone();
    expect(await layoutOf(page)).toBe("portrait");
    const viewport = await rect(page, '.panel[aria-label="Viewport"]');
    expect(viewport.top).toBeLessThan(1);
    expect(await page.$('.panel[aria-label="Viewport"] #client_inputbox')).not.toBeNull();
    const tabs = await page.$$eval('[role="tab"][data-tab]', (t) => t.map((e) => e.getAttribute("data-tab")));
    expect(tabs).not.toContain("viewport");
    expect(tabs).toHaveLength(10);
    expect(await panelsOnSlots(page)).toBe(true);
  });

  test("the on-screen keyboard doesn't flip the layout or move focus", async () => {
    const page = await onPhone();
    await showTab(page, "ooc");
    await page.focus('[aria-label="OOC message"]');
    // Chrome on Android shrinks the page's height for the keyboard (interactive-widget=resizes-content).
    await page.setViewport(phone(390, 330));
    await settle(300);
    expect([await layoutOf(page), await selectedTab(page), await focused(page)]).toEqual(["portrait", "ooc", "OOC message"]);
    await page.setViewport(phone(390, 844));
    await settle(300);
    expect([await layoutOf(page), await selectedTab(page), await focused(page)]).toEqual(["portrait", "ooc", "OOC message"]);
  });

  test("rotating switches between the portrait and landscape layouts", async () => {
    const page = await onPhone();
    await page.setViewport(phone(844, 390));
    await settle(300);
    expect(await layoutOf(page)).toBe("landscape");
    await page.setViewport(phone(390, 844));
    await settle(300);
    expect(await layoutOf(page)).toBe("portrait");
  });

  test("in landscape a phone keeps the compact default: viewport above IC options, the rest beside it", async () => {
    const page = await onPhone();
    await page.setViewport(phone(844, 390));
    await settle(300);
    expect(await layoutOf(page)).toBe("landscape");
    const viewport = await rect(page, '.panel[aria-label="Viewport"]');
    const options = await rect(page, '.panel[aria-label="IC Options"]');
    const chatlog = await rect(page, '.panel[aria-label="Chatlog"]');
    expect(options.top).toBeGreaterThanOrEqual(viewport.bottom - 1);
    expect(chatlog.left).toBeGreaterThanOrEqual(viewport.right - 1);
    expect(await page.$$eval(".tabs-wrap", (w) => w.length)).toBe(1);
  });

  test("the areas tree stays touch friendly and never scrolls sideways", async () => {
    const page = await onPhone();
    await showTab(page, "areas");
    await page.waitForSelector(".areas .area");

    const overflow = await page.$eval(
      ".areas",
      (el) => el.scrollWidth - el.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    const rows = await page.$$eval(".areas .area", (els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      }),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.width).toBeGreaterThan(0);
      expect(row.height).toBeGreaterThanOrEqual(44);
    }

    const stars = await page.$$eval(".areas .star", (els) =>
      els.map((el) => el.getBoundingClientRect().width),
    );
    for (const width of stars) expect(width).toBeGreaterThanOrEqual(44);

    const peopleChip = await page.$(".areas .people-chip");
    if (peopleChip) {
      const height = await peopleChip.evaluate((el) => el.getBoundingClientRect().height);
      expect(height).toBeGreaterThanOrEqual(36);
      const before = await page.$$eval(".areas .person", (els) => els.length);
      await peopleChip.click();
      const after = await page.$$eval(".areas .person", (els) => els.length);
      expect(after).toBeLessThan(before);
    }
  });

  test("text fields are at least 16px on touch screens, so iOS doesn't zoom into them", async () => {
    const small = (page: Page) =>
      page.$$eval("input, select, textarea", (fields) =>
        fields
          .filter((f) => !["checkbox", "radio", "range", "color", "hidden", "file"].includes((f as HTMLInputElement).type))
          .filter((f) => parseFloat(getComputedStyle(f).fontSize) < 16)
          .map((f) => f.getAttribute("aria-label") ?? f.getAttribute("placeholder") ?? f.tagName),
      );
    expect(await small(await onPhone())).toEqual([]);
    const desktop = await openClient(browser, server);
    await spectate(desktop);
    expect((await small(desktop)).length).toBeGreaterThan(0);
  });

  test("the IC composer grows, then scrolls at 40% of a short phone screen", async () => {
    const page = await onPhone();
    const input = "#client_inputbox";
    const before = await rect(page, input);
    const stageBefore = await rect(page, ".viewport-frame");
    const tabsBefore = await rect(page, ".portrait-tabs");
    await page.$eval(input, (el) => {
      const area = el as HTMLTextAreaElement;
      area.value = Array.from({ length: 40 }, (_, i) => `line ${i}`).join(String.fromCharCode(10));
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction((selector) => {
      const area = document.querySelector(selector) as HTMLTextAreaElement;
      return getComputedStyle(area).overflowY === "auto" && area.scrollHeight > area.clientHeight;
    }, {}, input);
    expect((await rect(page, input)).height).toBeGreaterThan(before.height);
    expect((await rect(page, input)).height).toBeLessThanOrEqual(321);
    expect(Math.abs((await rect(page, ".viewport-frame")).height - stageBefore.height)).toBeLessThan(2);
    expect((await rect(page, ".portrait-tabs")).top).toBeGreaterThan(tabsBefore.top + 10);

    // Focusing is what a real keyboard does; it also suppresses the rotation heuristic.
    await page.focus(input);
    await page.setViewport(phone(390, 330));
    await settle(300);
    expect(await layoutOf(page)).toBe("portrait");
    expect((await rect(page, input)).height).toBeLessThanOrEqual(133);
  });

  test("the OOC name row opens above the composer and survives the keyboard", async () => {
    const page = await onPhone();
    await showTab(page, "ooc");
    await page.click('[aria-label="Change OOC name"]');
    const row = await rect(page, ".name-row");
    const composer = await rect(page, ".composer");
    expect(row.bottom).toBeLessThanOrEqual(composer.top + 1);
    expect(
      await page.$eval('[aria-label="Custom OOC name"]', (input) => parseFloat(getComputedStyle(input).fontSize)),
    ).toBeGreaterThanOrEqual(16);
    await page.focus('[aria-label="Custom OOC name"]');
    await page.setViewport(phone(390, 330));
    await settle(300);
    expect([await layoutOf(page), await selectedTab(page), await focused(page)]).toEqual([
      "portrait",
      "ooc",
      "Custom OOC name",
    ]);
    await page.setViewport(phone(390, 844));
    await settle(300);
  });
});
