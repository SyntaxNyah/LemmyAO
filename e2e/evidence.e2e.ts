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

const openEvidenceTab = async (page: Page) => {
  await page.$eval('[data-tab="evidence"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
  await page.click('[data-tab="evidence"]');
};

/** Opens the "Add evidence" editor and its server folder picker. */
const openPicker = async (page: Page) => {
  await openEvidenceTab(page);
  await page.evaluate(() => {
    const button = [...document.querySelectorAll(".evidence button")].find((b) => b.textContent?.trim() === "Add evidence");
    (button as HTMLElement).click();
  });
  await page.waitForSelector(".evidence .editor");
  await page.click('[aria-label="Browse evidence images"]');
  await page.waitForSelector('[aria-label="Choose an evidence image"]');
  await page.waitForSelector('[data-evidence="test.png"]');
};

const fileNames = (page: Page) =>
  page.$$eval(".tile .file", (names) => names.map((name) => name.textContent?.trim() ?? ""));

describe("evidence picker", () => {
  test("browses the server's evidence folder and fills the image field", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await openPicker(page);

    // evidence.json, the evidence/ autoindex and the vanilla list all merge:
    // test.png comes from both lists, aaaffidavit.webp only from the folder.
    const names = await fileNames(page);
    expect(names).toContain("test.png");
    expect(names).toContain("aaaffidavit.webp");
    expect(names).toContain("empty.png");
    expect(names).not.toContain("notes.txt");
    expect(names).not.toContain("sub");

    await page.type('[aria-label="Search evidence images"]', "affidavit");
    await page.waitForFunction(() => {
      const tiles = [...document.querySelectorAll(".tile .file")];
      return tiles.length === 1 && tiles[0].textContent?.trim() === "aaaffidavit.webp";
    });

    await page.$eval('[aria-label="Search evidence images"]', (input) => {
      const field = input as HTMLInputElement;
      field.value = "";
      field.dispatchEvent(new Event("input"));
    });
    await page.waitForSelector('[data-evidence="test.png"]');
    await page.click('[data-evidence="test.png"] .pick');

    // Picking closes the picker and fills the editor without discarding the form.
    await page.waitForFunction(() => !document.querySelector('[aria-label="Choose an evidence image"]'));
    expect(await page.$eval('input[aria-label="Evidence image"]', (input) => (input as HTMLInputElement).value)).toBe("test.png");
    expect(await page.$eval(".evidence .editor .thumb img", (img) => img.getAttribute("src") ?? "")).toContain("/evidence/test.png");
  });

  test("random picks an image and closes the picker", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await openPicker(page);
    await page.click('[aria-label="Random evidence"]');
    await page.waitForFunction(() => !document.querySelector('[aria-label="Choose an evidence image"]'));
    expect(await page.$eval('input[aria-label="Evidence image"]', (input) => (input as HTMLInputElement).value)).not.toBe("");
    await settle(50);
  });
});

/** The MS fields of the last IC message the page sent. */
function lastMS(page: Page): string[] | undefined {
  const last = wires(page).filter((w) => w.startsWith("C: MS#")).at(-1);
  return last ? last.slice("C: MS#".length, -"#%".length).split("#") : undefined;
}

const cardCount = (page: Page) => page.$$eval(".evidence .card", (cards) => cards.length);

/** Adds a named item with the test image; returns the index it landed on. */
async function addEvidenceItem(page: Page, name: string): Promise<number> {
  const index = await cardCount(page);
  await page.evaluate(() => {
    const button = [...document.querySelectorAll(".evidence button")].find((b) => b.textContent?.trim() === "Add evidence");
    (button as HTMLElement).click();
  });
  await page.waitForSelector(".evidence .editor");
  await page.type(".evidence .editor input[required]", name);
  await page.type('.evidence input[role="combobox"]', "test.png");
  await page.evaluate(() => {
    const button = [...document.querySelectorAll(".evidence .editor button")].find((b) => b.textContent?.trim() === "Add");
    (button as HTMLElement).click();
  });
  await page.waitForFunction((n) => document.querySelector(".evidence .grid")?.textContent?.includes(n), {}, name);
  return index;
}

/** Selects the named item and arms it for the next message. */
async function presentItem(page: Page, name: string) {
  await page.evaluate((n) => {
    const card = [...document.querySelectorAll(".evidence .card")].find((c) => c.textContent?.includes(n));
    (card as HTMLElement).click();
  }, name);
  await page.waitForSelector(".evidence .detail");
  await page.evaluate(() => {
    const button = [...document.querySelectorAll(".evidence .detail button")].find((b) =>
      b.textContent?.includes("Present with next message"),
    );
    (button as HTMLElement).click();
  });
}

describe("presenting with the next message", () => {
  test("sends the armed evidence id and clears the presentation after the send", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await openEvidenceTab(page);
    const index = await addEvidenceItem(page, "Presented Item");
    await presentItem(page, "Presented Item");
    await page.waitForSelector(".ic-input .presenting");
    expect(await page.$eval(".ic-input .presenting", (chip) => chip.textContent?.trim() ?? "")).toContain("Presented Item");

    await page.click("#client_inputbox");
    await page.type("#client_inputbox", "presenting evidence");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() =>
      document.querySelector('[aria-label="In-character log"]')?.textContent?.includes("presenting evidence"),
    );
    expect(lastMS(page)![11]).toBe(String(index + 1));
    await page.waitForFunction(() => !document.querySelector(".ic-input .presenting"));
  });

  test("deleting an earlier item disarms a presentation whose item is gone", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await openEvidenceTab(page);
    await addEvidenceItem(page, "Earlier Item");
    await addEvidenceItem(page, "Later Item");
    await presentItem(page, "Later Item");
    await page.waitForSelector(".ic-input .presenting");

    // Removing the earlier item shortens the list past the armed index.
    await page.evaluate(() => {
      const card = [...document.querySelectorAll(".evidence .card")].find((c) => c.textContent?.includes("Earlier Item"));
      (card as HTMLElement).click();
    });
    await page.waitForSelector(".evidence .detail");
    await page.evaluate(() => {
      const button = [...document.querySelectorAll(".evidence .detail button")].find((b) => b.textContent?.trim() === "Delete");
      (button as HTMLElement).click();
    });
    await page.evaluate(() => {
      const button = [...document.querySelectorAll(".evidence .detail button")].find(
        (b) => b.textContent?.trim() === "Delete for everyone",
      );
      (button as HTMLElement).click();
    });
    await page.waitForFunction(() => !document.querySelector(".evidence .grid")?.textContent?.includes("Earlier Item"));

    await page.click("#client_inputbox");
    await page.type("#client_inputbox", "still sending");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('[aria-label="In-character log"]')?.textContent?.includes("still sending"));
    expect(lastMS(page)![11]).toBe("0");
  });
});
