import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { clientUrl, joinAs, launch, openClient, rect, say, settle, spectate, startServer, type Server } from "./harness";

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

async function client(): Promise<Page> {
  const page = await openClient(browser, server);
  await spectate(page);
  return page;
}

/** A joined character with one rendered IC message, so the chatbox has text. */
async function chatting(): Promise<Page> {
  const page = await openClient(browser, server);
  await joinAs(page, "Phoenix");
  await say(page, "hello chatbox");
  await page.waitForFunction(() => document.querySelector("#client_inner_chat")?.textContent?.includes("hello chatbox"));
  return page;
}

/** The inline scale a panel or the IC bar remembered, "1" when untouched. */
const scaleOf = (page: Page, selector: string) =>
  page.$eval(selector, (el) => (el as HTMLElement).style.getPropertyValue("--ui-scale") || "1");

/** Ctrl+wheel as the browser delivers it: modifiers plus a wheel at the element's centre. */
async function ctrlWheel(page: Page, selector: string, deltaY: number) {
  const box = await rect(page, selector);
  await page.mouse.move(box.left + box.width / 2, box.top + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel({ deltaY });
  await page.keyboard.up("Control");
  await settle(80);
}

describe("per-panel Ctrl+wheel text sizing", () => {
  test("only the panel under the pointer grows, and the size survives a reload", async () => {
    const page = await client();
    await page.click('[data-tab="settings"]');
    await settle(200);

    const settings = '.panel[aria-label="Settings"]';
    const heading = `${settings} .section h3`;
    const before = await rect(page, heading);
    const pageBefore = await page.evaluate(() => ({ width: innerWidth, dpr: devicePixelRatio }));
    await ctrlWheel(page, heading, -120);
    expect(await page.evaluate(() => ({ width: innerWidth, dpr: devicePixelRatio }))).toEqual(pageBefore);
    await page.waitForFunction(
      (selector) => (document.querySelector(selector) as HTMLElement).style.getPropertyValue("--ui-scale") === "1.1",
      {},
      settings,
    );

    const after = await rect(page, heading);
    expect(after.height).toBeGreaterThan(before.height);
    expect(await page.$eval(`${settings} > .settings`, (el) => getComputedStyle(el).zoom)).toBe("1.1");
    const fit = await page.$eval(settings, (panel) => {
      const child = panel.firstElementChild!.getBoundingClientRect();
      const parent = panel.getBoundingClientRect();
      return {
        left: child.left - parent.left,
        top: child.top - parent.top,
        width: child.width - (panel as HTMLElement).clientWidth,
        height: child.height - (panel as HTMLElement).clientHeight,
      };
    });
    expect(Math.abs(fit.left)).toBeLessThan(2);
    expect(Math.abs(fit.top)).toBeLessThan(2);
    expect(Math.abs(fit.width)).toBeLessThan(2);
    expect(Math.abs(fit.height)).toBeLessThan(2);
    expect(await scaleOf(page, '.panel[aria-label="OOC"]')).toBe("1");

    await page.goto(clientUrl(server), { waitUntil: "load" });
    await spectate(page);
    expect(await scaleOf(page, settings)).toBe("1.1");

    await page.click('[data-tab="settings"]');
    await settle(150);
    await ctrlWheel(page, heading, 120);
    await settle(80);
    expect(await scaleOf(page, settings)).toBe("1");
    expect(await page.$eval(`${settings} > .settings`, (el) => getComputedStyle(el).zoom)).toBe("1");
  });

  test("OOC and Chatlog resize independently", async () => {
    const page = await client();
    await page.click('[data-tab="ooc"]');
    await settle(150);
    await ctrlWheel(page, '.panel[aria-label="OOC"] .log', -120);
    await settle(80);
    expect(await scaleOf(page, '.panel[aria-label="OOC"]')).toBe("1.1");
    expect(await scaleOf(page, '.panel[aria-label="Chatlog"]')).toBe("1");

    await page.click('[data-tab="log"]');
    await settle(150);
    await ctrlWheel(page, '.panel[aria-label="Chatlog"] .log', -120);
    await settle(80);
    expect(await scaleOf(page, '.panel[aria-label="Chatlog"]')).toBe("1.1");
    expect(await scaleOf(page, '.panel[aria-label="OOC"]')).toBe("1.1");
    expect(await scaleOf(page, '.panel[aria-label="Settings"]')).toBe("1");
  });

  test("a wrapped line grows the composer downward and keeps the stage height", async () => {
    const page = await client();
    const input = "#client_inputbox";
    const before = await rect(page, input);
    const stageBefore = await rect(page, ".viewport-frame");
    const optionsBefore = await rect(page, '.panel[aria-label="IC Options"]');
    const slotBefore = await rect(page, '.slot[data-drop-slot="g.0.1"]');
    await page.type(input, "The quick brown fox jumps over the lazy dog. ".repeat(8));
    await page.waitForFunction(
      (selector) => (document.querySelector(selector) as HTMLTextAreaElement).clientHeight > 44,
      {},
      input,
    );
    const after = await rect(page, input);
    const stageAfter = await rect(page, ".viewport-frame");
    const optionsAfter = await rect(page, '.panel[aria-label="IC Options"]');
    const slotAfter = await rect(page, '.slot[data-drop-slot="g.0.1"]');
    expect(after.height).toBeGreaterThan(before.height);
    expect(after.top).toBeCloseTo(before.top, 0);
    expect(after.bottom).toBeGreaterThan(before.bottom + 10);
    expect(Math.abs(stageAfter.height - stageBefore.height)).toBeLessThan(2);
    expect(optionsAfter.top).toBeGreaterThan(optionsBefore.top + 10);
    expect(slotAfter.top).toBeGreaterThan(slotBefore.top + 10);
    expect(await page.$eval(input, (el) => (el as HTMLTextAreaElement).value)).not.toContain(String.fromCharCode(10));
  });

  test("the tab strip below the viewport moves with the grown composer", async () => {
    const layout = {
      root: {
        kind: "split",
        dir: "row",
        size: 1,
        children: [
          {
            kind: "split",
            dir: "column",
            size: 2.1,
            children: [
              { kind: "group", tabs: ["viewport"], active: "viewport", size: 2.4 },
              { kind: "group", tabs: ["emotes", "live2d"], active: "emotes", size: 1 },
            ],
          },
          {
            kind: "group",
            tabs: ["log", "ooc", "areas", "music", "players", "background", "evidence", "settings"],
            active: "log",
            size: 1,
          },
        ],
      },
    };
    const page = await openClient(browser, server, { storage: { panelLayout: JSON.stringify(layout) } });
    await spectate(page);
    const tab = '[data-tab="emotes"]';
    const before = await rect(page, tab);
    await page.type("#client_inputbox", "The quick brown fox jumps over the lazy dog. ".repeat(8));
    await page.waitForFunction(() => (document.querySelector("#client_inputbox") as HTMLTextAreaElement).clientHeight > 44);
    expect((await rect(page, tab)).top).toBeGreaterThan(before.top + 10);
  });

  test("Ctrl+wheel over the IC view scales the courtside chat text, not the input", async () => {
    const page = await chatting();
    const chat = "#client_chatcontainer";
    const input = "#client_inputbox";
    const chatFont = () => page.$eval(chat, (el) => Number.parseFloat(getComputedStyle(el).fontSize));
    const inputFont = () => page.$eval(input, (el) => Number.parseFloat(getComputedStyle(el).fontSize));
    const pageState = () => page.evaluate(() => ({ width: innerWidth, dpr: devicePixelRatio }));
    const beforeChat = await chatFont();
    const beforeInput = await inputFont();
    const beforePage = await pageState();

    await ctrlWheel(page, '.panel[aria-label="Viewport"] .viewport-box', -120);
    await page.waitForFunction(() => (document.querySelector(".shell") as HTMLElement).style.getPropertyValue("--ic-text-scale") === "1.1");
    await settle(100);
    expect(await chatFont()).toBeGreaterThan(beforeChat);
    expect(await inputFont()).toBeCloseTo(beforeInput, 1);
    expect(await pageState()).toEqual(beforePage);
    expect(await page.$eval('.panel[aria-label="Viewport"] > .viewport-panel', (el) => getComputedStyle(el).zoom)).toBe("1");

    // The input is still a valid wheel target, but it scales the same chat text.
    const beforeInputWheel = await chatFont();
    await ctrlWheel(page, input, -120);
    await page.waitForFunction(() => (document.querySelector(".shell") as HTMLElement).style.getPropertyValue("--ic-text-scale") === "1.2");
    await settle(100);
    expect(await chatFont()).toBeGreaterThan(beforeInputWheel);
    expect(await inputFont()).toBeCloseTo(beforeInput, 1);
  });

  test("Shift+Enter grows the composer and long text scrolls at its cap", async () => {
    const page = await client();
    const input = "#client_inputbox";
    const height = () => page.$eval(input, (el) => el.getBoundingClientRect().height);
    const beforeHeight = await height();

    await page.type(input, "first line");
    await page.keyboard.down("Shift");
    await page.keyboard.press("Enter");
    await page.keyboard.up("Shift");
    await page.type(input, "second line");
    await page.waitForFunction((selector) => (document.querySelector(selector) as HTMLTextAreaElement).clientHeight > 44, {}, input);
    expect(await height()).toBeGreaterThan(beforeHeight + 10);
    expect(await page.$eval(input, (el) => (el as HTMLTextAreaElement).value)).toContain(String.fromCharCode(10));

    await page.$eval(input, (el) => {
      const area = el as HTMLTextAreaElement;
      area.value = Array.from({ length: 40 }, (_, i) => `line ${i}`).join(String.fromCharCode(10));
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction((selector) => {
      const area = document.querySelector(selector) as HTMLTextAreaElement;
      return getComputedStyle(area).overflowY === "auto" && area.scrollHeight > area.clientHeight;
    }, {}, input);
    expect(await height()).toBeLessThanOrEqual(321);
    expect(await page.$eval(input, (el) => (el as HTMLTextAreaElement).scrollHeight)).toBeGreaterThan(
      await page.$eval(input, (el) => (el as HTMLTextAreaElement).clientHeight),
    );
  });
});
