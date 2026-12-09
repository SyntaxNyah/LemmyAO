import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { launch, openClient, settle, starCharacter, startServer, type Server } from "./harness";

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

async function picker(viewport?: { width: number; height: number; isMobile: boolean; hasTouch: boolean }): Promise<Page> {
  const page = await openClient(browser, server, viewport ? { viewport } : {});
  await page.waitForSelector(".sheet .tile .pick");
  return page;
}

const tileNames = (page: Page) => page.$$eval(".sheet .tile .name", (els) => els.map((el) => el.textContent?.trim() ?? ""));

async function openWardrobe(page: Page) {
  await page.click("[data-wardrobe-open]");
  await page.waitForSelector("[data-wardrobe]");
}

/** Clicks a folder rail row by its visible name. */
async function chooseFolder(page: Page, name: string) {
  await page.evaluate((label) => {
    const row = [...document.querySelectorAll(".folders .folder-row")].find(
      (button) => button.querySelector(".folder-name")?.textContent?.trim() === label,
    );
    if (!row) throw new Error(`no folder ${label}`);
    (row as HTMLElement).click();
  }, name);
  await settle(100);
}

const folderNames = (page: Page) =>
  page.$$eval(".folder-list .folder-name", (els) => els.map((el) => el.textContent?.trim() ?? ""));

async function addFolder(page: Page, name: string) {
  await page.type('input[aria-label="New folder name"]', name);
  await page.click("[data-add-folder]");
  await settle(100);
}

const folderId = (page: Page) => page.$eval("[data-folder-id]", (el) => (el as HTMLElement).dataset.folderId!);

describe("character wardrobe", () => {
  test("the favourites button hides every non-favourite", async () => {
    const page = await picker();
    const all = await tileNames(page);
    await starCharacter(page, "Edgeworth");
    await starCharacter(page, "test3d");
    expect(all.length).toBeGreaterThan(2);

    await page.click("[data-favourites-only]");
    await settle(100);
    expect((await tileNames(page)).sort()).toEqual(["Edgeworth", "test3d"]);
    expect(await page.$eval("[data-favourites-only]", (el) => (el as HTMLElement).getAttribute("aria-pressed"))).toBe("true");

    await page.click("[data-favourites-only]");
    await settle(100);
    expect((await tileNames(page)).length).toBe(all.length);
  });

  test("folders file characters by drag/drop, select, colour and sort, then persist", async () => {
    const page = await picker();
    await starCharacter(page, "Edgeworth");
    await starCharacter(page, "test3d");
    await openWardrobe(page);

    expect(await tileNames(page)).toEqual(["Edgeworth", "test3d"]);
    await addFolder(page, "Heroes");
    const heroes = await folderId(page);
    expect(await folderNames(page)).toEqual(["Heroes"]);

    await chooseFolder(page, "All characters");
    await page.select('.tile[data-character-name="Edgeworth"] .folder-select', heroes);
    await settle(100);
    expect(await page.$eval("[data-folder-id] .count", (el) => el.textContent?.trim())).toBe("1");

    // Drag the other favourite onto the folder; the big list is the source.
    await page.evaluate((id) => {
      const source = document.querySelector('.tile[data-character-name="test3d"]') as HTMLElement;
      const target = document.querySelector(`[data-folder-id="${id}"]`) as HTMLElement;
      const data = new DataTransfer();
      source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: data }));
      target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data }));
      target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
    }, heroes);
    await settle(100);
    expect(await page.$eval("[data-folder-id] .count", (el) => el.textContent?.trim())).toBe("2");

    await page.$eval("[data-folder-id] input[type=color]", (el) => {
      const input = el as HTMLInputElement;
      input.value = "#ff0000";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(await page.$eval("[data-folder-id] .folder-row", (el) => (el as HTMLElement).style.getPropertyValue("--folder-color"))).toBe("#ff0000");

    await addFolder(page, "Aardvark");
    expect(await folderNames(page)).toEqual(["Aardvark", "Heroes"]);
    await page.click("[data-sort-folders]");
    await settle(100);
    expect(await folderNames(page)).toEqual(["Heroes", "Aardvark"]);
    await page.click("[data-sort-folders]");

    await page.click('[aria-label="Rename Heroes"]');
    await page.focus('input[aria-label="Rename Heroes"]');
    await page.$eval('input[aria-label="Rename Heroes"]', (el) => {
      const input = el as HTMLInputElement;
      input.value = "Heroes 2";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.keyboard.press("Enter");
    await settle(100);
    expect(await folderNames(page)).toContain("Heroes 2");

    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".sheet .tile .pick");
    await openWardrobe(page);
    expect(await folderNames(page)).toContain("Heroes 2");
    expect(await page.$eval(`[data-folder-id="${heroes}"] .count`, (el) => el.textContent?.trim())).toBe("2");

    page.once("dialog", (dialog) => void dialog.accept());
    await page.click('[aria-label="Delete Aardvark"]');
    await settle(100);
    expect(await folderNames(page)).not.toContain("Aardvark");
  });

  test("a wardrobe JSON file imports favourites and folders", async () => {
    const page = await picker();
    await openWardrobe(page);
    const path = join(tmpdir(), `lemmyao-wardrobe-${Date.now()}.json`);
    try {
      await Bun.write(
        path,
        JSON.stringify({
          format: "lemmyao-wardrobe",
          version: 1,
          favouriteCharacters: ["edgeworth"],
          folders: [{ id: "imported", name: "Imported", color: "#64d39a", characters: ["edgeworth"] }],
        }),
      );
      const input = await page.$('input[aria-label="Import wardrobe JSON"]');
      expect(input).not.toBeNull();
      await input!.uploadFile(path);
      await page.waitForFunction(() => document.querySelector("[data-wardrobe] .wardrobe-notice")?.textContent?.includes("imported"));
      expect(await folderNames(page)).toContain("Imported");
      await chooseFolder(page, "Imported");
      expect(await tileNames(page)).toEqual(["Edgeworth"]);
    } finally {
      await rm(path, { force: true });
    }
  });

  test("the wardrobe is usable on a phone", async () => {
    const page = await picker({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await starCharacter(page, "Edgeworth");
    await openWardrobe(page);
    await addFolder(page, "Phone");
    const id = await folderId(page);
    await chooseFolder(page, "All characters");
    await page.select('.tile[data-character-name="Edgeworth"] .folder-select', id);
    await settle(100);
    expect(await page.$eval('[data-folder-id] .count', (el) => el.textContent?.trim())).toBe("1");
    const body = await page.$eval(".wardrobe-body", (el) => {
      const r = el.getBoundingClientRect();
      return { width: r.width, scroll: el.scrollWidth };
    });
    expect(body.scroll).toBeLessThanOrEqual(body.width + 1);
  });
});
