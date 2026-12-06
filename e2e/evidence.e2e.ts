import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { joinAs, launch, openClient, settle, startServer, type Server } from "./harness";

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
