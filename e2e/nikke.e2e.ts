import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Browser, Page } from "puppeteer";
import { nikkeSkeleton, png, SPINE_ATLAS } from "./assets";
import { joinAs, launch, openClient, say, settle, startServer, wires, type Server } from "./harness";

let server: Server;
let browser: Browser;

// PIXI needs a WebGL context; headless Chrome draws it with SwiftShader.
const WEBGL_ARGS = ["--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader"];
const NIKKE = "https://nikke-db-legacy.pages.dev/";
const MANIFEST = `${NIKKE}js/json/l2d.json`;
const IDOLLIST = "https://api.shinycolors.moe/spine/idollist";

/** Exact-URL stubs for the Nikke manifest and the c010 full/aim costumes. */
function nikkeStubs(): Record<string, unknown> {
  const stubs: Record<string, unknown> = {
    [MANIFEST]: [
      { name: "Rapi", id: "c010" },
      { name: "Rapi White Promise", id: "c010_02", version: 4.1 },
    ],
    // The tab still asks for the ShinyColors roster on join; keep it offline.
    [IDOLLIST]: [],
  };
  for (const path of ["l2d/c010/c010_00", "l2d/c010/aim/c010_aim_00"]) {
    const stem = path.split("/").pop() ?? "data";
    stubs[`${NIKKE}${path}.skel`] = nikkeSkeleton();
    // Nikke atlases name their page after the costume (`c010_00.png`), so the
    // loader must resolve the page from the atlas, not assume the folder.
    stubs[`${NIKKE}${path}.atlas`] = SPINE_ATLAS.replace(/^data\.png/, `${stem}.png`);
    stubs[`${NIKKE}${path}.png`] = png([200, 80, 80]);
  }
  return stubs;
}

const openLive2D = async (page: Page) => {
  await page.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
  await page.click('[data-tab="live2d"]');
};

describe("Nikke costumes", () => {
  beforeAll(async () => {
    server = await startServer();
    browser = await launch(WEBGL_ARGS);
  });

  afterAll(async () => {
    await browser?.close();
    server?.stop();
  });

  test("streams a .skel costume into court, poses and zoom included", async () => {
    const page = await openClient(browser, server, { stubs: nikkeStubs() });
    page.on("console", (message) => {
      const text = message.text();
      if (message.type() === "error" && !text.includes("Failed to load resource")) console.log(`[page] ${text}`);
    });
    page.on("pageerror", (error: unknown) =>
      console.log("[pageerror]", error instanceof Error ? error.message : String(error)),
    );
    await joinAs(page, "Phoenix");
    await openLive2D(page);

    // The Nikke source lists the manifest and applies a costume as the persona.
    await page.click('[data-live2d-source="nikke"]');
    await page.type('[aria-label="Nikke costumes"]', "rapi");
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".list li")].some((li) => li.textContent?.includes("Rapi")),
    );
    await page.evaluate(() => {
      const item = [...document.querySelectorAll(".list li")].find((li) => li.textContent?.includes("Rapi"));
      (item as HTMLElement).click();
    });
    try {
      await page.waitForSelector('[data-live2d-body="idle"]', { timeout: 45000 });
    } catch (error) {
      const status = await page
        .$eval("[data-live2d-status]", (el) => el.textContent?.trim())
        .catch(() => "(no status)");
      throw new Error(`The Nikke costume did not load (status: ${status}): ${(error as Error).message}`);
    }
    expect(await page.$eval("[data-live2d-current]", (el) => el.textContent)).toContain("idle");

    // Zoom travels with the Nikke costume on the wire.
    await page.$eval("[data-live2d-zoom]", (el) => {
      const input = el as HTMLInputElement;
      input.value = "150";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await say(page, "hi");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some((line) => line.startsWith("C: MS#") && line.includes("sc:nikke/c010/c010_00:idle*150")),
    ).toBe(true);

    // The looping idle is never re-issued by the liveness safety net.
    await page.evaluate(() => {
      (window as unknown as { __spineProbe?: boolean }).__spineProbe = true;
    });
    await page.waitForFunction(
      () => document.querySelector<HTMLElement>("canvas.client_char_spine")?.dataset.spineAnim === "idle",
    );
    await settle(2300);
    expect(
      await page.$eval("canvas.client_char_spine", (canvas) => (canvas as HTMLElement).dataset.spineReplays ?? "0"),
    ).toBe("0");

    // The Aim pose streams the aim skeleton from the pose subfolder.
    await page.click('[data-live2d-pose="aim"]');
    await page.waitForSelector('[data-live2d-body="idle"]', { timeout: 45000 });
    await say(page, "aim");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    expect(
      wires(page).some(
        (line) => line.startsWith("C: MS#") && line.includes("sc:nikke/c010/aim/c010_aim_00:idle*150"),
      ),
    ).toBe(true);
  }, 90000);
});
