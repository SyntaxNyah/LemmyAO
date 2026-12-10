import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { png, spineSkeleton, SPINE_ATLAS } from "./assets";
import { joinAs, launch, openClient, say, settle, startServer, wires, type Server } from "./harness";
import { trickcalAssetUrls, trickcalSkinCandidates, type TrickcalCharacter } from "../src/spine/trickcal";

let server: Server;
let browser: Browser;
const WEBGL_ARGS = ["--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader"];
const API = "https://lootandwaifus.com/api/trickcal/characters.json";

const VIVI: TrickcalCharacter = {
  id: "10061",
  name: "Vivi",
  krName: "",
  rarity: "SSR",
  role: "DPS",
  element: "Magic",
  damage: "Magic",
  position: "Front",
  server: "",
  icon: "",
};
const BROKEN: TrickcalCharacter = {
  ...VIVI,
  id: "99999",
  name: "Broken",
  rarity: "SR",
};

function assetStubs(character: TrickcalCharacter, body: string): Record<string, unknown> {
  const stubs: Record<string, unknown> = {};
  for (const skin of trickcalSkinCandidates(character)) {
    const urls = trickcalAssetUrls(character.name, skin.stem);
    stubs[urls.skel] = body;
    stubs[urls.atlas] = SPINE_ATLAS;
    stubs[new URL("data.png", urls.atlas).href] = png([200, 80, 80]);
  }
  return stubs;
}

function stubs(): Record<string, unknown> {
  return {
    [API]: [VIVI, BROKEN],
    ...assetStubs(VIVI, spineSkeleton()),
    ...assetStubs(BROKEN, "not a spine skeleton"),
  };
}

function requestLog(page: Page, part: string): string[] {
  const urls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(part)) urls.push(request.url());
  });
  return urls;
}

async function openTrickcal(page: Page): Promise<void> {
  await page.$eval("[data-tab=\"live2d\"]", (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
  await page.click("[data-tab=\"live2d\"]");
  await page.waitForSelector("[data-live2d-source=\"trickcal\"]");
  await page.click("[data-live2d-source=\"trickcal\"]");
  await page.waitForFunction(() =>
    document.querySelector("[data-live2d-trickcal-count]")?.textContent?.includes("characters"),
  );
}

async function pick(page: Page, name: string): Promise<void> {
  const input = "[aria-label=\"Trickcal characters\"]";
  await page.click(input);
  await page.type(input, name);
  await page.waitForFunction(
    (wanted) => [...document.querySelectorAll("[role=\"option\"]")].some((option) => option.textContent?.includes(wanted)),
    {},
    name,
  );
  await page.keyboard.press("Enter");
}

describe("Trickcal Live2D source", () => {
  beforeAll(async () => {
    server = await startServer();
    browser = await launch(WEBGL_ARGS);
  }, 30000);

  afterAll(async () => {
    await browser?.close();
    server?.stop();
  });

  test("loads a character, probes skins and sends the persona on the wire", async () => {
    const page = await openClient(browser, server, { stubs: stubs() });
    const apiHits = requestLog(page, "api/trickcal/characters.json");
    await joinAs(page, "Phoenix");
    await openTrickcal(page);
    await pick(page, "Vivi");
    await page.waitForSelector('[data-live2d-trickcal-skin="Vivi"]', { timeout: 30000 });
    await page.click('[data-live2d-trickcal-skin="Vivi"]');
    await page.waitForSelector(".live2d canvas", { timeout: 45000 });
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-current]")?.textContent?.includes("Vivi - Base"),
    );
    expect(apiHits).toHaveLength(1);

    await say(page, "Trickcal time");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    await settle(300);
    expect(
      wires(page).some(
        (line) => line.startsWith("C: MS#") && line.includes("sc:trickcal/Vivi/Vivi:"),
      ),
    ).toBe(true);
  }, 90000);

  test("shows the report message when a character's files cannot load", async () => {
    const page = await openClient(browser, server, { stubs: stubs() });
    await joinAs(page, "Phoenix");
    await openTrickcal(page);
    await pick(page, "Broken");
    await page.waitForSelector('[data-live2d-trickcal-skin="Broken"]', { timeout: 30000 });
    await page.click('[data-live2d-trickcal-skin="Broken"]');
    await page.waitForFunction(
      () => document.querySelector("[data-live2d-status]")?.getAttribute("data-live2d-needs-fix") === "true",
      { timeout: 30000 },
    );
    expect(await page.$eval("[data-live2d-status]", (element) => element.textContent)).toContain(
      "This character needs to be fixed. Report it to the maintainer.",
    );
  }, 90000);
});
