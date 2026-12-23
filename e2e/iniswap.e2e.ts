import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import {
  dragTab,
  joinAs,
  launch,
  layoutTree,
  openClient,
  panelsOnSlots,
  rect,
  setEditMode,
  settle,
  spectate,
  startServer,
  wires,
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

/** Opens the Iniswap tab, scrolling it into view in the strip first. */
async function openIniswap(page: Page) {
  await page.$eval('[data-tab="iniswap"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
  await page.click('[data-tab="iniswap"]');
  await page.waitForFunction(() => {
    const panel = document.querySelector('.panel[aria-label="Iniswap"]') as HTMLElement | null;
    return !!panel && panel.style.display !== "none";
  });
}

/** The last IC message the page sent, split into its MS fields. */
function lastMS(page: Page): string[] | undefined {
  const last = wires(page).filter((w) => w.startsWith("C: MS#")).at(-1);
  return last ? last.slice("C: MS#".length, -"#%".length).split("#") : undefined;
}

const entries = (page: Page) =>
  page.$$eval("[data-iniswap-entry]", (els) => els.map((el) => (el as HTMLElement).dataset.iniswapEntry));

const emoteTitles = (page: Page) => page.$$eval(".emotes .tile", (els) => els.map((el) => el.getAttribute("title")));

const waitForStatus = (page: Page, text: string) =>
  page.waitForFunction((want) => document.querySelector("[data-iniswap-status]")?.textContent?.includes(want), {}, text);

describe("iniswap", () => {
  test("typing a folder name swaps the IC speaker while keeping the roster slot", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await openIniswap(page);

    await page.type("[data-iniswap-input]", "Maya");
    await page.click("[data-iniswap-apply]");
    await waitForStatus(page, "Iniswapped as Maya.");
    await page.waitForFunction(() => [...document.querySelectorAll(".emotes .tile")].some((t) => t.getAttribute("title") === "Wink"));
    expect(await emoteTitles(page)).toEqual(["Wink", "Point"]);
    expect(await page.$eval("[data-iniswap-current]", (el) => el.textContent?.trim())).toBe("Phoenix");

    await page.type("#client_inputbox", "as maya");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('[aria-label="In-character log"]')?.textContent?.includes("as maya"));
    const swapped = lastMS(page)!;
    expect(swapped[2]).toBe("Maya");
    expect(swapped[8]).toBe("4"); // Phoenix's roster slot

    await page.click("[data-iniswap-reset]");
    await page.waitForFunction(() => [...document.querySelectorAll(".emotes .tile")].some((t) => t.getAttribute("title") === "Normal"));
    expect(await emoteTitles(page)).toEqual(["Normal", "Slam"]);

    await page.type("#client_inputbox", "as phoenix");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('[aria-label="In-character log"]')?.textContent?.includes("as phoenix"));
    const restored = lastMS(page)!;
    expect(restored[2]).toBe("Phoenix");
    expect(restored[8]).toBe("4");
  });

  test("fetching the list reads iniswap.txt, filters it, and swaps to a picked entry", async () => {
    const page = await openClient(browser, server, {
      stubs: { [`${server.url}/iniswap.txt`]: "# server swaps\n\nMaya\nEdgeworth\n" },
    });
    await joinAs(page, "Phoenix");
    await openIniswap(page);

    await page.click("[data-iniswap-fetch]");
    await page.waitForFunction(() => document.querySelectorAll("[data-iniswap-entry]").length === 2);
    expect(await entries(page)).toEqual(["Maya", "Edgeworth"]);

    await page.type('[aria-label="Search iniswap list"]', "may");
    await settle(50);
    expect(await entries(page)).toEqual(["Maya"]);

    await page.click('[data-iniswap-entry="Maya"]');
    await waitForStatus(page, "Iniswapped as Maya.");
    expect(await page.$eval('[data-iniswap-entry="Maya"]', (el) => el.getAttribute("aria-selected"))).toBe("true");
    await page.waitForFunction(() => [...document.querySelectorAll(".emotes .tile")].some((t) => t.getAttribute("title") === "Wink"));

    await page.type("#client_inputbox", "picked from list");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('[aria-label="In-character log"]')?.textContent?.includes("picked from list"));
    expect(lastMS(page)![2]).toBe("Maya");
  });

  test("a server without iniswap.txt says there is no list", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await openIniswap(page);

    await page.click("[data-iniswap-fetch]");
    await waitForStatus(page, "doesn't provide an iniswap list");
    expect(await entries(page)).toEqual([]);
  });

  test("a list with only comments is reported as empty", async () => {
    const page = await openClient(browser, server, {
      stubs: { [`${server.url}/iniswap.txt`]: "# nothing here\n\n" },
    });
    await joinAs(page, "Phoenix");
    await openIniswap(page);

    await page.click("[data-iniswap-fetch]");
    await waitForStatus(page, "iniswap list is empty");
    expect(await entries(page)).toEqual([]);
  });

  test("spectators are told to pick a character first and cannot iniswap", async () => {
    const page = await openClient(browser, server);
    await spectate(page);
    await openIniswap(page);

    expect(await page.$eval("[data-iniswap-spectating]", (el) => el.textContent?.trim() ?? "")).toContain("Pick a character first");
    expect(await page.$eval("[data-iniswap-input]", (el) => (el as HTMLInputElement).disabled)).toBe(true);
    expect(await page.$eval("[data-iniswap-apply]", (el) => (el as HTMLButtonElement).disabled)).toBe(true);
    expect(await page.$eval("[data-iniswap-fetch]", (el) => (el as HTMLButtonElement).disabled)).toBe(true);
  });

  test("the Iniswap tab drags between panels like any other tab", async () => {
    const page = await openClient(browser, server);
    await spectate(page);
    await setEditMode(page, true);
    const viewport = await rect(page, '.slot[data-drop-slot="g.0.0"]');
    await dragTab(page, "iniswap", viewport.left + viewport.width / 2, viewport.top + 24);
    const side = ["log", "live2d", "ooc", "areas", "music", "players", "background", "evidence", "settings"];
    expect(await layoutTree(page)).toEqual({ row: [{ column: [["iniswap"], ["viewport"], ["emotes"]] }, side] });
    expect(await panelsOnSlots(page)).toBe(true);
  });
});
