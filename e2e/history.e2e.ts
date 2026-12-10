import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { joinAs, launch, openClient, startServer, type Server } from "./harness";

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

const IC = "#client_inputbox";
const OOC = '[aria-label="OOC message"]';

const inputValue = (page: Page, selector: string) =>
  page.$eval(selector, (el) => (el as HTMLInputElement | HTMLTextAreaElement).value);

async function setInput(page: Page, selector: string, value: string) {
  await page.$eval(
    selector,
    (el, next) => {
      (el as HTMLInputElement).value = next;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    value,
  );
}

async function sendIC(page: Page, text: string) {
  await page.focus(IC);
  await page.type(IC, text);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => (document.querySelector("#client_inputbox") as HTMLTextAreaElement).value === "");
}

async function sendOOC(page: Page, text: string) {
  await page.focus(OOC);
  await page.type(OOC, text);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (t) => document.querySelector('[aria-label="Out-of-character chat"]')?.textContent?.includes(t),
    {},
    text,
  );
}

async function ctrlZ(page: Page) {
  await page.keyboard.down("Control");
  await page.keyboard.press("z");
  await page.keyboard.up("Control");
}

describe("input history", () => {
  test("Up/Down walk sent IC lines, preserve the draft, and Ctrl+Z steps older", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await sendIC(page, "first IC line");
    await sendIC(page, "second IC line");

    await page.focus(IC);
    await page.type(IC, "unsent draft");
    await page.$eval(IC, (el) => (el as HTMLTextAreaElement).setSelectionRange(0, 0));

    await page.keyboard.press("ArrowUp");
    expect(await inputValue(page, IC)).toBe("second IC line");
    await page.keyboard.press("ArrowUp");
    expect(await inputValue(page, IC)).toBe("first IC line");
    await page.keyboard.press("ArrowUp");
    expect(await inputValue(page, IC)).toBe("first IC line");
    await page.keyboard.press("ArrowDown");
    expect(await inputValue(page, IC)).toBe("second IC line");
    await page.keyboard.press("ArrowDown");
    expect(await inputValue(page, IC)).toBe("unsent draft");

    // Ctrl+Z is the requested extra older step, not native undo.
    await setInput(page, IC, "");
    await page.focus(IC);
    await ctrlZ(page);
    expect(await inputValue(page, IC)).toBe("second IC line");
    await ctrlZ(page);
    expect(await inputValue(page, IC)).toBe("first IC line");

    // Multi-line caret movement still wins away from the start of the text.
    await setInput(page, IC, "line one\nline two");
    await page.focus(IC);
    await page.$eval(IC, (el) => {
      const input = el as HTMLTextAreaElement;
      input.setSelectionRange(input.value.length, input.value.length);
    });
    await page.keyboard.press("ArrowUp");
    expect(await inputValue(page, IC)).toBe("line one\nline two");
    await page.$eval(IC, (el) => (el as HTMLTextAreaElement).setSelectionRange(0, 0));
    await page.keyboard.press("ArrowUp");
    expect(await inputValue(page, IC)).toBe("second IC line");
  }, 20000);

  test("OOC has its own Up/Down history", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await sendIC(page, "IC only");

    await page.click('[data-tab="ooc"]');
    await page.waitForSelector(OOC);
    await sendOOC(page, "first OOC line");
    await sendOOC(page, "second OOC line");

    await page.focus(OOC);
    await page.keyboard.press("ArrowUp");
    expect(await inputValue(page, OOC)).toBe("second OOC line");
    await page.keyboard.press("ArrowUp");
    expect(await inputValue(page, OOC)).toBe("first OOC line");
    await page.keyboard.press("ArrowDown");
    expect(await inputValue(page, OOC)).toBe("second OOC line");
    await page.keyboard.press("ArrowDown");
    expect(await inputValue(page, OOC)).toBe("");

    // The IC ring did not bleed into OOC, and vice versa.
    await page.focus(IC);
    await page.keyboard.press("ArrowUp");
    expect(await inputValue(page, IC)).toBe("IC only");
  }, 20000);

  test("a new session starts with empty history", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await sendIC(page, "old session line");

    await page.reload({ waitUntil: "load" });
    await joinAs(page, "Phoenix");
    await page.focus(IC);
    await page.keyboard.press("ArrowUp");
    expect(await inputValue(page, IC)).toBe("");
  }, 20000);
});
