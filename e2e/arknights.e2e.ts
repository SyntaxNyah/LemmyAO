import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { arkSkeleton, png, SPINE_ATLAS } from "./assets";
import { joinAs, launch, openClient, say, startServer, wires, type Server } from "./harness";
import { ARK_MANIFEST, ARK_MODELS } from "../src/spine/arknights";

let server: Server;
let browser: Browser;

// PIXI needs a WebGL context; headless Chrome draws it with SwiftShader.
const WEBGL_ARGS = ["--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader"];

/** A manifest with one model in every category/subcategory, ASCII labels only. */
const MANIFEST = {
  storageDirectory: { Operator: "models", Enemy: "models_enemies", DynIllust: "models_illust" },
  data: {
    "002_amiya": {
      assetId: "build_char_002_amiya",
      type: "Operator",
      style: "BuildingDefault",
      name: "Amiya",
      appellation: "Amiya",
      skinGroupId: "DEFAULT",
      skinGroupName: "Default",
      sortTags: ["Operator", "Rarity_5"],
      assetList: {
        ".atlas": "build_char_002_amiya.atlas",
        ".png": "build_char_002_amiya.png",
        ".skel": "build_char_002_amiya.skel",
      },
    },
    "002_amiya_epoque#4": {
      assetId: "build_char_002_amiya_epoque#4",
      type: "Operator",
      style: "BuildingSkin",
      name: "Amiya",
      appellation: "Amiya",
      skinGroupId: "2020#sale",
      skinGroupName: "Epoque #4",
      sortTags: ["Operator", "Rarity_5", "Skinned"],
      assetList: {
        ".atlas": "build_char_002_amiya_epoque#4.atlas",
        ".png": "build_char_002_amiya_epoque#4.png",
        ".skel": "build_char_002_amiya_epoque#4.skel",
      },
    },
    "10001_trslim": {
      assetId: "enemy_10001_trslim",
      type: "Enemy",
      style: null as string | null,
      name: "Originium Slug",
      appellation: "",
      skinGroupId: "",
      skinGroupName: "",
      sortTags: ["Enemy", "EnemyNormal"],
      assetList: {
        ".atlas": "enemy_10001_trslim.atlas",
        ".png": "enemy_10001_trslim.png",
        ".skel": "enemy_10001_trslim.skel",
      },
    },
    "10003_trwlpl": {
      assetId: "enemy_10003_trwlpl",
      type: "Enemy",
      style: null as string | null,
      name: "Shielded Runner",
      appellation: "",
      skinGroupId: "",
      skinGroupName: "",
      sortTags: ["Enemy", "EnemyElite"],
      assetList: {
        ".atlas": "enemy_10003_trwlpl.atlas",
        ".png": "enemy_10003_trwlpl.png",
        ".skel": "enemy_10003_trwlpl.skel",
      },
    },
    "10004_boss": {
      assetId: "enemy_10004_boss",
      type: "Enemy",
      style: null as string | null,
      name: "Big Boss",
      appellation: "",
      skinGroupId: "",
      skinGroupName: "",
      sortTags: ["Enemy", "EnemyBoss"],
      assetList: {
        ".atlas": "enemy_10004_boss.atlas",
        ".png": "enemy_10004_boss.png",
        ".skel": "enemy_10004_boss.skel",
      },
    },
    dyn_illust_1012_skadi2: {
      assetId: "dyn_illust_1012_skadi2",
      type: "DynIllust",
      style: null as string | null,
      name: "Skadi",
      appellation: "Skadi the Corrupting Heart",
      skinGroupId: "DEFAULT",
      skinGroupName: "Default",
      sortTags: ["Operator", "Special", "Rarity_6", "DynIllust"],
      assetList: {
        ".atlas": "dyn_illust_char_1012_skadi2.atlas",
        ".png": "dyn_illust_char_1012_skadi2.png",
        ".skel": "dyn_illust_char_1012_skadi2.skel",
      },
    },
  },
} as const;

/** Exact-URL stubs for the Ark-Models manifest and every model in it. */
function arkStubs(): Record<string, unknown> {
  const stubs: Record<string, unknown> = { [ARK_MANIFEST]: MANIFEST };
  for (const [folder, entry] of Object.entries(MANIFEST.data)) {
    const directory = MANIFEST.storageDirectory[entry.type as keyof typeof MANIFEST.storageDirectory];
    const base = `${ARK_MODELS}${encodeURIComponent(directory)}/${encodeURIComponent(folder)}/`;
    const skel = entry.assetList[".skel"];
    const atlas = entry.assetList[".atlas"];
    const page = entry.assetList[".png"];
    stubs[`${base}${encodeURIComponent(skel)}`] = arkSkeleton();
    // The atlas page name carries `#` for skins; the loader must encode it.
    stubs[`${base}${encodeURIComponent(atlas)}`] = SPINE_ATLAS.replace(/^data\.png/, page);
    stubs[`${base}${encodeURIComponent(page)}`] = png([40, 140, 90]);
  }
  return stubs;
}

const openLive2D = async (page: Page) => {
  await page.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
  await page.click('[data-tab="live2d"]');
};

const pickFromList = async (page: Page, needle: string) => {
  await page.waitForFunction(
    (text) => [...document.querySelectorAll(".list li")].some((li) => li.textContent?.includes(text)),
    {},
    needle,
  );
  await page.evaluate((text) => {
    const item = [...document.querySelectorAll(".list li")].find((li) => li.textContent?.includes(text));
    (item as HTMLElement).click();
  }, needle);
};

const currentText = (page: Page) => page.$eval("[data-live2d-current]", (el) => el.textContent ?? "");

describe("Arknights models", () => {
  beforeAll(async () => {
    server = await startServer();
    browser = await launch(WEBGL_ARGS);
  });

  afterAll(async () => {
    await browser?.close();
    server?.stop();
  });

  test("operators (defaults + skins), enemies and illustrations stream into court", async () => {
    const page = await openClient(browser, server, { stubs: arkStubs() });
    page.on("console", (message) => {
      const text = message.text();
      if (message.type() === "error" && !text.includes("Failed to load resource")) console.log(`[page] ${text}`);
    });
    page.on("pageerror", (error: unknown) =>
      console.log("[pageerror]", error instanceof Error ? error.message : String(error)),
    );
    await joinAs(page, "Phoenix");
    await openLive2D(page);

    // Operators, skins: a folder and atlas page name carrying `#`.
    await page.click('[data-live2d-source="arknights"]');
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-ark-count]")?.textContent?.includes("2 models"),
    );
    await page.click('[data-live2d-ark-sub="skins"]');
    await page.type('[aria-label="Arknights models"]', "epoque");
    await pickFromList(page, "Amiya - Epoque");
    await page.waitForFunction(
      () => document.querySelector("[data-live2d-current]")?.textContent?.includes("Epoque #4"),
      { timeout: 45000 },
    );
    await page.waitForSelector('[data-live2d-body="Default"]', { timeout: 45000 });
    await say(page, "skin");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some(
        (line) => line.startsWith("C: MS#") && line.includes("sc:arknights/002_amiya_epoque~4:Default"),
      ),
    ).toBe(true);

    // Operators, defaults.
    await page.click('[data-live2d-ark-sub="default"]');
    await page.type('[aria-label="Arknights models"]', "amiya");
    await pickFromList(page, "Amiya");
    await page.waitForFunction(() => {
      const text = document.querySelector("[data-live2d-current]")?.textContent ?? "";
      return text.includes("Amiya") && !text.includes("Epoque");
    });
    await page.waitForSelector('[data-live2d-body="Default"]', { timeout: 45000 });
    await say(page, "default");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some((line) => line.startsWith("C: MS#") && line.includes("sc:arknights/002_amiya:Default")),
    ).toBe(true);

    // Enemies: elite models stream the same way.
    await page.click('[data-live2d-ark-category="enemy"]');
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-ark-count]")?.textContent?.includes("3 models"),
    );
    await page.click('[data-live2d-ark-sub="elite"]');
    await page.type('[aria-label="Arknights models"]', "runner");
    await pickFromList(page, "Shielded Runner");
    await page.waitForFunction(
      () => (document.querySelector("[data-live2d-current]")?.textContent ?? "").includes("Shielded Runner"),
      { timeout: 45000 },
    );
    await page.waitForSelector('[data-live2d-body="Default"]', { timeout: 45000 });
    await say(page, "elite");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some(
        (line) => line.startsWith("C: MS#") && line.includes("sc:arknights/10003_trwlpl:Default"),
      ),
    ).toBe(true);

    // Bosses are their own subcategory.
    await page.click('[data-live2d-ark-sub="boss"]');
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-ark-count]")?.textContent?.includes("1 model"),
    );

    // Illustrations: animated E2 art, no subcategories.
    await page.click('[data-live2d-ark-category="illust"]');
    expect(await page.$("[data-live2d-ark-sub]")).toBeNull();
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-ark-count]")?.textContent?.includes("1 model"),
    );
    await page.type('[aria-label="Arknights models"]', "skadi");
    await pickFromList(page, "Skadi");
    await page.waitForFunction(
      () => (document.querySelector("[data-live2d-current]")?.textContent ?? "").includes("Skadi"),
      { timeout: 45000 },
    );
    await page.waitForSelector('[data-live2d-body="Default"]', { timeout: 45000 });
    await say(page, "illust");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some(
        (line) => line.startsWith("C: MS#") && line.includes("sc:arknights/dyn_illust_1012_skadi2:Default"),
      ),
    ).toBe(true);
    expect(await currentText(page)).toContain("Skadi");
  }, 120000);
});
