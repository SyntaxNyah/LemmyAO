import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import {
  clientUrl,
  dragTab,
  launch,
  layoutTree,
  openCharacterPicker,
  openClient,
  panelsOnSlots,
  rect,
  setEditMode,
  settle,
  showTab,
  spectate,
  starCharacter,
  startServer,
  type Server,
} from "./harness";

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

/** The one group the layout-file fixture keeps beside the viewport and IC options. */
const SIDE = ["log", "ooc", "areas", "music", "players", "background", "evidence", "iniswap", "settings"];
const slot = (key: string) => `.slot[data-drop-slot="${key}"]`;

/** A valid layout file; `extra` adds fields such as favouriteCharacters. */
const layoutFile = (extra: Record<string, unknown> = {}) => ({
  format: "lemmyao-layout",
  version: 1,
  panelLayout: {
    root: {
      kind: "split",
      dir: "row",
      size: 1,
      children: [
        { kind: "group", tabs: ["viewport", "emotes"], active: "viewport", size: 1 },
        { kind: "group", tabs: SIDE, active: "music", size: 1 },
      ],
    },
  },
  layoutViewportPortrait: 0.4,
  ...extra,
});

/** Clicks Export layout and returns the JSON handed to the download, without saving a file. */
async function exportedLayout(page: Page) {
  await page.evaluate(() => {
    const holder = window as unknown as { __layoutBlob?: Blob };
    holder.__layoutBlob = undefined;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob: Blob) => {
      holder.__layoutBlob = blob;
      return create(blob);
    };
    // The download plumbing is unit-tested; keep headless Chrome from saving a file.
    HTMLAnchorElement.prototype.click = () => {};
  });
  await page.evaluate(() => {
    ([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Export layout") as HTMLElement).click();
  });
  await page.waitForFunction(() => (window as unknown as { __layoutBlob?: Blob }).__layoutBlob !== undefined);
  return page.evaluate(async () => JSON.parse(await (window as unknown as { __layoutBlob: Blob }).__layoutBlob.text()));
}

async function editing(): Promise<Page> {
  const page = await openClient(browser, server);
  await spectate(page);
  await setEditMode(page, true);
  return page;
}

describe("landscape layout", () => {
  test("by default a desktop browser gets three columns: log over areas, the viewport over IC options, OOC over the rest", async () => {
    const page = await openClient(browser, server);
    await spectate(page);
    const viewport = await rect(page, '.panel[aria-label="Viewport"]');
    const options = await rect(page, '.panel[aria-label="IC Options"]');
    const chatlog = await rect(page, '.panel[aria-label="Chatlog"]');
    const areas = await rect(page, '.panel[aria-label="Areas"]');
    const ooc = await rect(page, '.panel[aria-label="OOC"]');
    const background = await rect(page, '.panel[aria-label="Background"]');
    // The middle column: the message bar sits right under the stage.
    expect(options.top).toBeGreaterThanOrEqual(viewport.bottom - 1);
    expect(Math.abs(options.left - viewport.left)).toBeLessThan(1);
    // The left column: the chat log above the areas, both left of the stage.
    expect(areas.top).toBeGreaterThanOrEqual(chatlog.bottom - 1);
    expect(Math.abs(areas.left - chatlog.left)).toBeLessThan(1);
    expect(chatlog.right).toBeLessThanOrEqual(viewport.left + 1);
    // The right column: OOC above the remaining tabs, right of the stage.
    expect(background.top).toBeGreaterThanOrEqual(ooc.bottom - 1);
    expect(Math.abs(background.left - ooc.left)).toBeLessThan(1);
    expect(ooc.left).toBeGreaterThanOrEqual(viewport.right - 1);
    // Lone tabs show no tab bar; the two groups with more than one tab do.
    expect(await page.$$eval(".tabs-wrap", (w) => w.length)).toBe(2);
    for (const lone of ["log", "emotes", "ooc"]) expect(await page.$(`[data-tab="${lone}"]`)).toBeNull();
    for (const grouped of ["areas", "music", "settings"]) expect(await page.$(`[data-tab="${grouped}"]`)).not.toBeNull();
    expect(await page.$('.panel[aria-label="Viewport"] #client_inputbox')).not.toBeNull();
    expect(await panelsOnSlots(page)).toBe(true);
  });

  test("turning on edit mode moves nothing; lone tabs get a floating handle", async () => {
    const page = await openClient(browser, server);
    await spectate(page);
    await showTab(page, "settings");
    await settle(150);
    const slots = () => page.$$eval(".slot", (s) => s.map((e) => JSON.stringify(e.getBoundingClientRect())));
    const before = await slots();
    await setEditMode(page, true);
    expect(await slots()).toEqual(before);
    expect(await page.$$eval(".tabs-wrap.floating", (w) => w.length)).toBe(4);
  });

  test("a tab dropped beside a stacked panel splits only that panel", async () => {
    const page = await editing();
    const arranged = await rect(page, slot("g.0.1"));
    await dragTab(page, "background", arranged.left + arranged.width / 2, arranged.bottom - 20);
    expect(await layoutTree(page)).toEqual({
      row: [
        { column: [["log"], ["areas", "music"], ["background"]] },
        { column: [["viewport"], ["emotes"]] },
        { column: [["ooc"], ["evidence", "iniswap", "players", "settings"]] },
      ],
    });
    const top = await rect(page, slot("g.0.1"));
    await dragTab(page, "music", top.right - 20, top.top + top.height / 2);
    expect(await layoutTree(page)).toEqual({
      row: [
        { column: [["log"], { row: [["areas"], ["music"]] }, ["background"]] },
        { column: [["viewport"], ["emotes"]] },
        { column: [["ooc"], ["evidence", "iniswap", "players", "settings"]] },
      ],
    });
    expect(await panelsOnSlots(page)).toBe(true);
  });

  test("a tab dropped on a panel's top edge goes above it", async () => {
    const page = await editing();
    const viewport = await rect(page, slot("g.1.0"));
    await dragTab(page, "ooc", viewport.left + viewport.width / 2, viewport.top + 24);
    expect(await layoutTree(page)).toEqual({
      row: [
        { column: [["log"], ["areas", "music"]] },
        { column: [["ooc"], ["viewport"], ["emotes"]] },
        ["background", "evidence", "iniswap", "players", "settings"],
      ],
    });
  });

  test("a tab dropped on the screen's left edge gets a full-height panel there", async () => {
    const page = await editing();
    await dragTab(page, "areas", 4, 400);
    expect(await layoutTree(page)).toEqual({
      row: [
        ["areas"],
        { column: [["log"], ["music"]] },
        { column: [["viewport"], ["emotes"]] },
        { column: [["ooc"], ["background", "evidence", "iniswap", "players", "settings"]] },
      ],
    });
    const areas = await rect(page, '.panel[aria-label="Areas"]');
    const viewport = await rect(page, '.panel[aria-label="Viewport"]');
    expect(areas.left).toBeLessThan(1);
    expect(viewport.left).toBeGreaterThanOrEqual(areas.right - 1);
  });

  test("the viewport moves like any tab, keeping the message being typed", async () => {
    const page = await editing();
    await page.type("#client_inputbox", "half a sentence");
    await page.$eval('[data-drop-strip="g.2.1"]', (e) => (e.scrollLeft = 0));
    const strip = await rect(page, '[data-drop-strip="g.2.1"]');
    await dragTab(page, "viewport", strip.left + 6, strip.top + strip.height / 2);
    expect(await layoutTree(page)).toEqual({
      row: [
        { column: [["log"], ["areas", "music"]] },
        ["emotes"],
        { column: [["ooc"], ["viewport", "background", "evidence", "iniswap", "players", "settings"]] },
      ],
    });
    expect(await page.$eval("#client_inputbox", (e) => (e as HTMLInputElement).value)).toBe("half a sentence");
    expect(await panelsOnSlots(page)).toBe(true);
  });

  test("a split knob resizes the panels beside it, and only the knob shows the resize cursor", async () => {
    const page = await editing();
    const knob = await rect(page, ".split-knob.sideways");
    const cursor = (x: number, y: number) => page.evaluate((px, py) => getComputedStyle(document.elementFromPoint(px, py)!).cursor, x, y);
    const cx = knob.left + knob.width / 2;
    const cy = knob.top + knob.height / 2;
    expect(await cursor(cx, cy)).toBe("col-resize");
    expect(await cursor(cx, cy > 300 ? 120 : cy + 250)).not.toBe("col-resize");
    const before = await rect(page, slot("g.0.0"));
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx - 100, cy, { steps: 5 });
    await page.mouse.up();
    await settle(200);
    const after = await rect(page, slot("g.0.0"));
    expect(after.width).toBeWithin(before.width - 110, before.width - 90);
  });

  test("the layout survives a reload, and Reset layout restores the default", async () => {
    const page = await editing();
    const side = await rect(page, slot("g.2.1"));
    await dragTab(page, "evidence", side.left + side.width / 2, side.bottom - 20);
    const saved = await layoutTree(page);
    await page.goto(clientUrl(server), { waitUntil: "load" });
    await spectate(page);
    expect(await layoutTree(page)).toEqual(saved);
    expect(await page.$('.slot[data-drop-slot="g.2.2"]')).not.toBeNull();
    await showTab(page, "settings");
    await page.evaluate(() => ([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Reset layout") as HTMLElement).click());
    await settle(200);
    expect(await layoutTree(page)).toBeNull();
    expect(await page.$$eval(".tabs-wrap", (w) => w.length)).toBe(2);
  });

  test("the viewport fits its panel at 4:3, or 16:9 when that's set", async () => {
    const page = await openClient(browser, server);
    await spectate(page);
    const ratio = async () => {
      const f = await rect(page, ".viewport-frame");
      return f.width / f.height;
    };
    expect(await ratio()).toBeCloseTo(4 / 3, 1);
    await showTab(page, "settings");
    await page.evaluate(() =>
      ([...document.querySelectorAll("label.check")].find((l) => l.textContent?.trim() === "16:9 viewport")!.querySelector("input") as HTMLInputElement).click(),
    );
    await settle(200);
    expect(await ratio()).toBeCloseTo(16 / 9, 1);
  });

  test("a layout JSON file picked in Settings replaces the arrangement", async () => {
    const page = await editing();
    const path = join(tmpdir(), `lemmyao-layout-${Date.now()}.json`);
    const imported = layoutFile();

    try {
      await Bun.write(path, JSON.stringify(imported));
      const input = await page.$('input[type="file"]');
      expect(input).not.toBeNull();
      await input!.uploadFile(path);
      await page.waitForFunction(() => document.querySelector("[data-layout-status]")?.textContent?.includes("imported"));

      expect(await layoutTree(page)).toEqual({ row: [["viewport", "emotes"], SIDE] });
      expect(await page.evaluate(() => localStorage.getItem("layoutViewportPortrait"))).toBe("0.4");
      expect(await page.evaluate(() => document.cookie)).toContain("lemmyao_layout=");
    } finally {
      await rm(path, { force: true });
    }
  });

  test("exporting includes favourites and wardrobe only when the box is ticked", async () => {
    const page = await editing();
    await openCharacterPicker(page);
    await starCharacter(page, "Edgeworth");
    await starCharacter(page, "test3d");
    await page.click("[data-wardrobe-open]");
    await page.waitForSelector("[data-wardrobe]");
    await page.type('input[aria-label="New folder name"]', "Export test");
    await page.click("[data-add-folder]");
    await settle(100);
    await page.click('.sheet [aria-label="Spectate"]');
    await page.waitForFunction(() => !document.querySelector(".sheet"));
    await showTab(page, "settings");

    const included = () =>
      page.evaluate(() => {
        const label = [...document.querySelectorAll("label.check")].find(
          (l) => l.textContent?.trim() === "Include favourite characters",
        );
        return (label!.querySelector("input") as HTMLInputElement).checked;
      });
    expect(await included()).toBe(false);
    const lean = await exportedLayout(page);
    expect(lean.favouriteCharacters).toBeUndefined();
    expect(lean.wardrobe).toBeUndefined();

    await page.evaluate(() => {
      const label = [...document.querySelectorAll("label.check")].find(
        (l) => l.textContent?.trim() === "Include favourite characters",
      );
      (label!.querySelector("input") as HTMLInputElement).click();
    });
    expect(await included()).toBe(true);
    const full = await exportedLayout(page);
    expect(full.favouriteCharacters).toEqual(["edgeworth", "test3d"]);
    expect(full.wardrobe.folders[0].name).toBe("Export test");
  });

  test("importing a layout applies its favourites and pins them in file order", async () => {
    const page = await openClient(browser, server);
    await spectate(page);
    await showTab(page, "settings");
    const path = join(tmpdir(), `lemmyao-layout-favourites-${Date.now()}.json`);
    try {
      await Bun.write(path, JSON.stringify(layoutFile({ favouriteCharacters: ["test3d", "Edgeworth"] })));
      const input = await page.$('input[type="file"]');
      expect(input).not.toBeNull();
      await input!.uploadFile(path);
      await page.waitForFunction(() =>
        document.querySelector("[data-layout-status]")?.textContent?.includes("favourites imported"),
      );

      const stored = await page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) => name.startsWith("favouriteCharacters_"));
        return key ? JSON.parse(localStorage.getItem(key)!) : null;
      });
      expect(stored).toEqual(["test3d", "edgeworth"]);

      await showTab(page, "emotes");
      await openCharacterPicker(page);
      const pinned = await page.$$eval(".sheet .tile .name", (names) =>
        names.slice(0, 2).map((name) => name.textContent?.trim()),
      );
      expect(pinned).toEqual(["test3d", "Edgeworth"]);
    } finally {
      await rm(path, { force: true });
    }
  });
});
