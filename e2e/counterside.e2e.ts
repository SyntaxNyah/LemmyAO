import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { counterSkeleton, png, SPINE_ATLAS } from "./assets";
import { joinAs, launch, openClient, say, startServer, wires, type Server } from "./harness";
import { CS_BASE, CS_MANIFEST } from "../src/spine/counterside";

let server: Server;
let browser: Browser;

// PIXI needs a WebGL context; headless Chrome draws it with SwiftShader.
const WEBGL_ARGS = ["--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader"];

interface Fixture {
  category: string;
  bundle: string;
  variant: string;
  name: string;
  displayName: string;
}

const MODELS: Fixture[] = [
  {
    category: "combat",
    bundle: "ab_unit_game_spine_nkm_unit_m_sl_heavy_tank",
    variant: "M_SL_HEAVY_TANK",
    name: "M_SL_HEAVY_TANK",
    displayName: "Heavy Tank",
  },
  {
    category: "sd",
    bundle: "ab_unit_sd_spine_nkm_unit_reaper_m_siege",
    variant: "UNIT_SD_REAPER_M_SIEGE",
    name: "UNIT_SD_REAPER_M_SIEGE",
    displayName: "Reaper Siege",
  },
  {
    category: "illustration",
    bundle: "ab_unit_illust_nkm_unit_c_yoo_mi_na",
    variant: "UNIT_ILLUST_C_YOO_MI_NA",
    name: "UNIT_ILLUST_C_YOO_MI_NA",
    displayName: "Yoo Mina Illustration",
  },
  {
    category: "skill_trophy",
    bundle: "ab_trophy_skill_test",
    variant: "TROPHY_SKILL_TEST",
    name: "TROPHY_SKILL_TEST",
    displayName: "Skill Trophy Emblem",
  },
  {
    category: "fx",
    bundle: "ab_fx_white_noise",
    variant: "FX_WHITE_NOISE",
    name: "FX_WHITE_NOISE",
    displayName: "White Noise FX",
  },
];

function modelEntry(fixture: Fixture) {
  const directory = `/spine/${fixture.category}/${fixture.bundle}/${fixture.variant}/`;
  return {
    id: `${fixture.category}/${fixture.bundle}/${fixture.variant}/${fixture.variant}`,
    kind: "spine",
    category: fixture.category,
    categories: [fixture.category],
    name: fixture.name,
    displayName: fixture.displayName,
    bundle: fixture.bundle,
    variant: fixture.variant,
    relativeDirectory: `${fixture.category}/${fixture.bundle}/${fixture.variant}`,
    jsonUrl: `${directory}${fixture.variant}.json`,
    atlasUrl: `${directory}${fixture.variant}.atlas`,
    textureUrl: `${directory}${fixture.variant}.png`,
    bytes: { json: 1024, atlas: 256, texture: 4096 },
  };
}

const CATEGORY_IDS = [
  "illustration",
  "combat",
  "sd",
  "operator_illustration",
  "other_illustration",
  "other_combat",
  "other_sd",
  "unit_sd_trophy_illustration",
  "unit_sd_trophy_sd",
  "skill_trophy",
  "decorative_trophy",
  "fx",
  "ui_event",
];

const MANIFEST = {
  version: 13,
  spineVersion: "3.7.93",
  count: MODELS.length,
  categories: CATEGORY_IDS.map((id) => ({
    id,
    label: id,
    count: MODELS.filter((model) => model.category === id).length,
  })),
  models: MODELS.map(modelEntry),
};

/** Exact-URL stubs for the Counter:Side manifest and every fixture model. */
function csStubs(): Record<string, unknown> {
  const stubs: Record<string, unknown> = { [CS_MANIFEST]: MANIFEST };
  for (const fixture of MODELS) {
    const entry = modelEntry(fixture);
    const directory = `${CS_BASE}${entry.jsonUrl.slice(0, entry.jsonUrl.lastIndexOf("/") + 1)}`;
    stubs[CS_BASE + entry.jsonUrl] = counterSkeleton();
    stubs[CS_BASE + entry.atlasUrl] = SPINE_ATLAS.replace(/^data\.png/, `${fixture.variant}.png`);
    stubs[`${directory}${fixture.variant}.png`] = png([60, 120, 160]);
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

describe("Counter:Side models", () => {
  beforeAll(async () => {
    server = await startServer();
    browser = await launch(WEBGL_ARGS);
  });

  afterAll(async () => {
    await browser?.close();
    server?.stop();
  });

  test("employees, illustrations, trophies and effects stream into court", async () => {
    const page = await openClient(browser, server, { stubs: csStubs() });
    page.on("console", (message) => {
      const text = message.text();
      if (message.type() === "error" && !text.includes("Failed to load resource")) console.log(`[page] ${text}`);
    });
    page.on("pageerror", (error: unknown) =>
      console.log("[pageerror]", error instanceof Error ? error.message : String(error)),
    );
    await joinAs(page, "Phoenix");
    await openLive2D(page);

    // Employees: the default group lists combat + SD, with per-category counts.
    await page.click('[data-live2d-source="counter"]');
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-cs-count]")?.textContent?.includes("2 models"),
    );
    expect(await page.$eval('[data-live2d-cs-category="combat"]', (el) => el.textContent)).toContain("(1)");
    await page.click('[data-live2d-cs-category="combat"]');
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-cs-count]")?.textContent?.includes("1 model"),
    );
    await page.type('[aria-label="Counter:Side models"]', "heavy");
    await pickFromList(page, "Heavy Tank");
    await page.waitForFunction(
      () => (document.querySelector("[data-live2d-current]")?.textContent ?? "").includes("Heavy Tank"),
      { timeout: 45000 },
    );
    try {
      await page.waitForSelector('[data-live2d-body="ASTAND"]', { timeout: 45000 });
    } catch (error) {
      const debug = await page.evaluate(() => ({
        status: document.querySelector("[data-live2d-status]")?.textContent ?? "",
        current: document.querySelector("[data-live2d-current]")?.textContent ?? "",
        bodies: [...document.querySelectorAll("[data-live2d-body]")].map((el) =>
          el.getAttribute("data-live2d-body"),
        ),
      }));
      throw new Error(`Counter:Side model did not load: ${JSON.stringify(debug)}`);
    }
    await say(page, "unit");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some(
        (line) =>
          line.startsWith("C: MS#") &&
          line.includes("sc:counter/ab_unit_game_spine_nkm_unit_m_sl_heavy_tank/M_SL_HEAVY_TANK:ASTAND"),
      ),
    ).toBe(true);

    // Illustrations group.
    await page.click('[data-live2d-cs-group="illustrations"]');
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-cs-count]")?.textContent?.includes("1 model"),
    );
    await page.type('[aria-label="Counter:Side models"]', "yoo");
    await pickFromList(page, "Yoo Mina Illustration");
    await page.waitForFunction(
      () => (document.querySelector("[data-live2d-current]")?.textContent ?? "").includes("Yoo Mina"),
      { timeout: 45000 },
    );
    await page.waitForSelector('[data-live2d-body="ASTAND"]', { timeout: 45000 });
    await say(page, "illust");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some(
        (line) =>
          line.startsWith("C: MS#") &&
          line.includes("sc:counter/ab_unit_illust_nkm_unit_c_yoo_mi_na/UNIT_ILLUST_C_YOO_MI_NA:ASTAND"),
      ),
    ).toBe(true);

    // Trophies: the skill-trophy category.
    await page.click('[data-live2d-cs-group="trophies"]');
    await page.click('[data-live2d-cs-category="skill_trophy"]');
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-cs-count]")?.textContent?.includes("1 model"),
    );
    await page.type('[aria-label="Counter:Side models"]', "trophy");
    await pickFromList(page, "Skill Trophy Emblem");
    await page.waitForFunction(
      () => (document.querySelector("[data-live2d-current]")?.textContent ?? "").includes("Skill Trophy"),
      { timeout: 45000 },
    );
    await page.waitForSelector('[data-live2d-body="ASTAND"]', { timeout: 45000 });
    await say(page, "trophy");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some(
        (line) =>
          line.startsWith("C: MS#") &&
          line.includes("sc:counter/ab_trophy_skill_test/TROPHY_SKILL_TEST:ASTAND"),
      ),
    ).toBe(true);

    // Effects & UI group.
    await page.click('[data-live2d-cs-group="fx"]');
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-cs-count]")?.textContent?.includes("1 model"),
    );
    expect(await page.$('[data-live2d-cs-category="ui_event"]')).not.toBeNull();
    await page.type('[aria-label="Counter:Side models"]', "noise");
    await pickFromList(page, "White Noise FX");
    await page.waitForFunction(
      () => (document.querySelector("[data-live2d-current]")?.textContent ?? "").includes("White Noise"),
      { timeout: 45000 },
    );
    await page.waitForSelector('[data-live2d-body="ASTAND"]', { timeout: 45000 });
    await say(page, "fx");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some(
        (line) =>
          line.startsWith("C: MS#") && line.includes("sc:counter/ab_fx_white_noise/FX_WHITE_NOISE:ASTAND"),
      ),
    ).toBe(true);
    expect(await currentText(page)).toContain("White Noise");
  }, 120000);
});
