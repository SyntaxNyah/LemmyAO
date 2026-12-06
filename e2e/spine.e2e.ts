import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { png, spineSkeleton, SPINE_ATLAS } from "./assets";
import { joinAs, launch, openClient, say, settle, startServer, type Server } from "./harness";

let server: Server;
let browser: Browser;

// PIXI needs a WebGL context; headless Chrome draws it with SwiftShader.
const WEBGL_ARGS = ["--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader"];

const DRESS_API = "https://api.shinycolors.moe/spine/dresslist?idolId=26";
const STAND_PATH = "spine/idols/stand/9999990010/";
const CB_PATH = "spine/idols/cb/9999990010/";

const DRESSLIST = [
  {
    exist: true,
    assets: {
      idols: [
        { path: CB_PATH, type: "cb" },
        { path: STAND_PATH, type: "stand" },
      ],
    },
    idolId: 26,
    dressName: "Test Idol",
    enzaId: "9999990010",
    dressType: "P_SSR",
  },
];

/** Stubs for the dress API and every costume file, keyed by exact URL. */
function costumeStubs(): Record<string, unknown> {
  const stubs: Record<string, unknown> = { [DRESS_API]: DRESSLIST };
  for (const path of [STAND_PATH, CB_PATH]) {
    const base = `${server.url}/shinycolors/${path}`;
    stubs[`${base}data.json`] = spineSkeleton();
    stubs[`${base}data.atlas`] = SPINE_ATLAS;
    stubs[`${base}data.png`] = png([200, 80, 80]);
  }
  return stubs;
}

/** The courtroom test character: a char.ini declaring `model = data.json`. */
function spineCharacterStubs(): Record<string, unknown> {
  const base = `${server.url}/characters/spinetest/`;
  return {
    [`${base}char.ini`]:
      "[Options]\nname = SpineTest\nshowname = SpineTest\nside = def\nblips = male\nmodel = data.json\n\n[Emotions]\nnumber = 2\n1 = Normal#-#normal#0#1\n2 = Wait#wait#wait#1#1\n",
    [`${base}(a)normal.png`]: png([0, 200, 0]),
    [`${base}(b)normal.png`]: png([0, 0, 200]),
    [`${base}wait.apng`]: png([0, 150, 150]),
    [`${base}data.json`]: spineSkeleton(),
    [`${base}data.atlas`]: SPINE_ATLAS,
    [`${base}data.png`]: png([200, 80, 80]),
  };
}

/** Collects every request URL containing `part`, live. */
function requestLog(page: Page, part: string): string[] {
  const urls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(part)) urls.push(request.url());
  });
  return urls;
}

const openSettings = async (page: Page) => {
  await page.$eval('[data-tab="settings"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
  await page.click('[data-tab="settings"]');
};

/** Surfaces page errors and spine loader warnings in the test output. */
function watchPage(page: Page) {
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" || text.toLowerCase().includes("spine")) {
      console.log(`[page:${message.type()}] ${text}`);
    }
  });
  page.on("pageerror", (error: unknown) =>
    console.log("[pageerror]", error instanceof Error ? error.message : String(error)),
  );
}

describe("spine costumes", () => {
  beforeAll(async () => {
    server = await startServer();
    browser = await launch(WEBGL_ARGS);
  });

  afterAll(async () => {
    await browser?.close();
    server?.stop();
  });

  test("the settings viewer loads a dress list, previews a costume, and serves repeats from the cache", async () => {
    const page = await openClient(browser, server, { stubs: costumeStubs() });
    watchPage(page);
    const apiHits = requestLog(page, "api.shinycolors.moe");
    const costumeHits = requestLog(page, "9999990010");
    await joinAs(page, "Phoenix");
    await openSettings(page);

    await page.type("[data-spine-idol]", "26");
    await page.click("[data-spine-load]");
    await page.waitForFunction(() => document.querySelectorAll("[data-spine-costume]").length === 2);
    expect(apiHits.length).toBe(1);
    expect(costumeHits.length).toBe(0);

    // Asking for the same idol again is answered from the local cache.
    await page.click("[data-spine-load]");
    await settle(300);
    expect(apiHits.length).toBe(1);

    // Picking a costume downloads its three files exactly once.
    await page.click('[data-spine-costume="stand"]');
    try {
      await page.waitForSelector("[data-spine-animations] .check", { timeout: 45000 });
    } catch (error) {
      const status = await page
        .$eval("[data-spine-status]", (el) => el.textContent?.trim())
        .catch(() => "(no status)");
      throw new Error(`The spine preview did not load (status: ${status}): ${(error as Error).message}`);
    }
    expect(costumeHits.length).toBe(3);
    const names = await page.$$eval("[data-spine-animations] .check", (labels) =>
      labels.map((label) => label.textContent?.trim()),
    );
    expect(names).toEqual(["wait", "talk"]);
    // Like the source viewer: `wait` starts checked (and playing).
    expect(
      await page.$eval("[data-spine-animations] .check input", (box) => (box as HTMLInputElement).checked),
    ).toBe(true);
    expect(await page.$eval("[data-spine-status]", (el) => el.textContent)).toContain("animations");

    // Re-picking the same costume never touches the host again.
    await page.click('[data-spine-costume="stand"]');
    await settle(300);
    expect(costumeHits.length).toBe(3);

    // Clear cache: the same costume starts a fresh download.
    await page.click("[data-spine-clear]");
    await page.waitForFunction(() => !document.querySelector("[data-spine-preview]"));
    await page.click('[data-spine-costume="stand"]');
    await page.waitForSelector("[data-spine-animations] .check");
    expect(costumeHits.length).toBe(6);
  }, 90000);

  test("courtroom spine characters render on their own canvas", async () => {
    const page = await openClient(browser, server, { stubs: spineCharacterStubs() });
    watchPage(page);
    await joinAs(page, "SpineTest");
    await say(page, "Objection!");
    await page.waitForSelector("#client_def_char > canvas.client_char_spine", { timeout: 45000 });
    const size = await page.$eval("#client_def_char > canvas.client_char_spine", (canvas) => {
      const element = canvas as HTMLCanvasElement;
      return { width: element.clientWidth, height: element.clientHeight };
    });
    expect(size.width).toBeGreaterThan(0);
    expect(size.height).toBeGreaterThan(0);
    // The sprite behind the canvas is blanked so it can't peek through.
    await page.waitForFunction(() => {
      const img = document.querySelector("#client_def_char > img") as HTMLImageElement | null;
      return !!img && img.src.startsWith("data:");
    });
  }, 90000);
});
