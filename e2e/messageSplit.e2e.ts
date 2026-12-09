import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { joinAs, launch, openClient, settle, startServer, wires, type Server } from "./harness";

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

const messages = (page: Page) => wires(page).filter((line) => line.startsWith("C: MS#"));

async function joined(settings: Record<string, string>): Promise<Page> {
  const page = await openClient(browser, server, { storage: settings });
  await joinAs(page, "Phoenix");
  return page;
}

async function typeLongMessage(page: Page, length = 260) {
  await page.type("#client_inputbox", "a".repeat(length));
  await page.keyboard.press("Enter");
}

describe("long IC message queue", () => {
  test("the split controls are available in Settings", async () => {
    const page = await joined({});
    await page.click('[data-tab="settings"]');
    await page.waitForSelector('input[aria-label="Characters per message part"]');
    expect(await page.$eval('input[aria-label="Characters per message part"]', (el) => (el as HTMLInputElement).value)).toBe("250");
    expect(await page.$eval('input[aria-label="Seconds between message parts"]', (el) => (el as HTMLInputElement).value)).toBe("3");
    await page.evaluate(() => {
      const label = [...document.querySelectorAll("label.check")].find((l) => l.textContent?.includes("Split long IC messages"));
      (label!.querySelector("input") as HTMLInputElement).click();
    });
    expect(await page.evaluate(() => localStorage.getItem("splitLongMessages"))).toBe("false");
  }, 20000);

  test("splits at the configured limit and spaces the parts", async () => {
    const page = await joined({
      splitLongMessages: "true",
      messageSplitLimit: "120",
      messageSplitDelay: "1",
    });
    const before = messages(page).length;
    await typeLongMessage(page);
    await settle(2300);
    const parts = messages(page).slice(before).map((line) => line.split("#")[5]);
    expect(parts.map((part) => part.length)).toEqual([120, 120, 20]);
    expect(parts.join("")).toBe("a".repeat(260));
  }, 20000);

  test("can be disabled in settings", async () => {
    const page = await joined({
      splitLongMessages: "false",
      messageSplitLimit: "120",
      messageSplitDelay: "1",
    });
    const before = messages(page).length;
    await typeLongMessage(page);
    await settle(300);
    const parts = messages(page).slice(before).map((line) => line.split("#")[5]);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toHaveLength(260);
  }, 20000);
});
