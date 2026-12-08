import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import type { Browser, Page } from "puppeteer";
import { png, spineSkeleton, SPINE_ATLAS } from "./assets";
import { joinAs, launch, openClient, say, settle, startServer, wires, type Server } from "./harness";

let server: Server;
let browser: Browser;

// PIXI needs a WebGL context; headless Chrome draws it with SwiftShader.
const WEBGL_ARGS = ["--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader"];

const DRESS_API = "https://api.shinycolors.moe/spine/dresslist?idolId=26";
const IDOLLIST_API = "https://api.shinycolors.moe/spine/idollist";
const STAND_PATH = "spine/idols/stand/1040260010/";
const CB_PATH = "spine/idols/cb/1040260010/";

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
    enzaId: "1040260010",
    dressType: "P_SSR",
  },
];

/** Stubs for the dress API and every costume file, keyed by exact URL. */
function costumeStubs(): Record<string, unknown> {
  const stubs: Record<string, unknown> = {
    [DRESS_API]: DRESSLIST,
    [IDOLLIST_API]: [{ idolId: 26, idolName: "Test Idol", nickName: "phoenix" }],
  };
  for (const path of [STAND_PATH, CB_PATH]) {
    const base = `${server.url}/shinycolors/${path}`;
    stubs[`${base}data.json`] = spineSkeleton();
    stubs[`${base}data.atlas`] = SPINE_ATLAS;
    stubs[`${base}data.png`] = png([200, 80, 80]);
  }
  return stubs;
}

/** The courtroom test character; `model` picks local files or the API stream. */
function spineCharacterStubs(model = "data.json"): Record<string, unknown> {
  const base = `${server.url}/characters/spinetest/`;
  return {
    ...costumeStubs(),
    [`${base}char.ini`]:
      `[Options]\nname = SpineTest\nshowname = SpineTest\nside = def\nblips = male\nmodel = ${model}\n\n[Emotions]\nnumber = 2\n1 = Normal#-#normal#0#1\n2 = Wait#wait#wait#1#1\n`,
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
    const apiHits = requestLog(page, "dresslist?idolId=26");
    const costumeHits = requestLog(page, "1040260010");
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
    expect(names).toEqual(["wait", "talk", "lip_wait", "face_smile", "dance", "skill1"]);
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
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    const size = await page.$eval("canvas.client_char_spine", (canvas) => {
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

  test("characters can stream their costume from the ShinyColors API", async () => {
    const page = await openClient(browser, server, {
      stubs: spineCharacterStubs("shinycolors:1040260010"),
    });
    watchPage(page);
    const costumeHits = requestLog(page, "1040260010");
    await joinAs(page, "SpineTest");
    // A live2d-model character hides the sprite grid and points at the tab.
    expect(await page.$(".emotes")).toBeNull();
    expect(await page.$("[data-live2d-note]")).not.toBeNull();
    await say(page, "Objection!");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    // The dress list resolved the costume and streamed its three data files.
    expect(costumeHits).toHaveLength(3);
  }, 90000);

  test("the Live2D tab turns a normal character into a streamed costume", async () => {
    const page = await openClient(browser, server, { stubs: costumeStubs() });
    watchPage(page);
    await joinAs(page, "Phoenix");
    // Normal characters keep their sprite grid until a persona is picked.
    expect(await page.$(".emotes .tile")).not.toBeNull();
    await page.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
    await page.click('[data-tab="live2d"]');
    // The idol menu offers names from the roster API (nick/name), and the
    // joined character's name auto-matches an idol: her costumes show without
    // any extra click.
    await page.waitForFunction(() =>
      [...document.querySelectorAll("[data-live2d-idol] option")].some((option) =>
        option.textContent?.includes("phoenix/Test Idol"),
      ),
    );
    await page.waitForFunction(() => document.querySelectorAll("[data-live2d-costume]").length === 2);
    expect(await page.$eval("[data-live2d-idol]", (el) => (el as HTMLSelectElement).value)).toBe("26");
    // Scroll down to the costume list, then picking one returns to the preview.
    await page.$eval(".live2d", (el) => el.scrollTo({ top: el.scrollHeight }));
    await page.$eval(".live2d", (el) => {
      const outer = el.closest(".panel") as HTMLElement | null;
      if (outer) outer.scrollTop = el.scrollHeight;
    });
    await page.click('[data-live2d-costume="stand"]');
    await page.waitForSelector('[data-live2d-body="talk"]');
    await page.waitForFunction(() => {
      const inner = document.querySelector(".live2d") as HTMLElement | null;
      const outer = inner?.closest(".panel") as HTMLElement | null;
      return (inner?.scrollTop ?? 0) < 40 && (outer?.scrollTop ?? 0) < 40;
    });
    // One body animation, plus a lip_ overlay that merges with it.
    await page.click('[data-live2d-body="talk"]');
    const overlay = await page.$('[data-live2d-overlay="lip_wait"]');
    expect(overlay).not.toBeNull();
    await overlay!.click();
    // A custom zoom travels with the persona so everyone renders it.
    await page.$eval("[data-live2d-zoom]", (el) => {
      const input = el as HTMLInputElement;
      input.value = "150";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(await page.$eval("[data-live2d-zoom]", (el) => (el as HTMLInputElement).value)).toBe("150");
    await say(page, "Objection!");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    // Every supporting client learns the exact costume path, animation and zoom.
    const wire = wires(page).find(
      (line) =>
        line.startsWith("C: MS#") && line.includes("sc:spine/idols/stand/1040260010/:talk+lip_wait*150"),
    );
    expect(wire).toBeDefined();

    // Changing the animation must not re-frame the character: the fit uses
    // the load-time bounds and only re-runs when framing inputs change.
    // Let the first message finish laying the canvas out before sampling.
    await settle(1000);
    const scaleBefore = await page.$eval(
      "canvas.client_char_spine",
      (canvas) => (canvas as HTMLElement).dataset.spineScale,
    );
    expect(scaleBefore).toBeDefined();
    await page.click('[data-live2d-body="dance"]');
    await say(page, "again");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    await settle(1500);
    const scaleAfter = await page.$eval(
      "canvas.client_char_spine",
      (canvas) => (canvas as HTMLElement).dataset.spineScale ?? "<none>",
    );
    expect(scaleAfter).toBe(scaleBefore);

    // Position pad: lift the character 15% like the IC options do, then send
    // again. The canvas must keep covering the window instead of sliding with
    // the slot (otherwise its top edge slices the rig, zoomed or not).
    await page.evaluate(() => {
      const field = [...document.querySelectorAll("label.check")].find((l) => l.textContent?.trim() === "Lock Y");
      const input = field!.querySelector("input")!;
      if (input.checked) input.click();
    });
    await page.waitForFunction(() => !(document.querySelector("#offset-y") as HTMLInputElement).disabled);
    await page.click("#offset-y");
    await page.$eval("#offset-y", (el) => ((el as HTMLInputElement).value = ""));
    await page.type("#offset-y", "15");
    await page.keyboard.press("Tab");
    await say(page, "wawa");
    // A spine message must NOT move the slot: the offset becomes a render pan,
    // so the canvas (inside the slot) never slides its edge into the rig.
    await page.waitForFunction(() => (document.getElementById("client_def_char") as HTMLElement).style.top === "0%");
    const offsetCover = await page.evaluate(() => {
      const canvas = document.querySelector("canvas.client_char_spine");
      const win = document.getElementById("client_gamewindow");
      if (!canvas || !win) return null;
      const c = canvas.getBoundingClientRect();
      const w = win.getBoundingClientRect();
      return {
        dx: Math.abs(c.left - w.left),
        dy: Math.abs(c.top - w.top),
        canvas: `${Math.round(c.width)}x${Math.round(c.height)}`,
        window: `${Math.round(w.width)}x${Math.round(w.height)}`,
      };
    });
    console.log("offset coverage", JSON.stringify(offsetCover));
    mkdirSync("e2e-artifacts", { recursive: true });
    await page.screenshot({ path: "e2e-artifacts/spine-offset.png" });
    expect(offsetCover).not.toBeNull();
    expect(offsetCover!.dy).toBeLessThan(2);

    // "Use sprites" must not brick the tab: the same panel keeps working.
    await page.click("[data-live2d-clear]");
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-current]")?.textContent?.toLowerCase().includes("no costume picked"),
    );
    await page.click('[data-live2d-costume="stand"]');
    await page.waitForSelector('[data-live2d-body="talk"]');
    // A fresh costume starts back at 100% zoom.
    expect(await page.$eval("[data-live2d-zoom]", (el) => (el as HTMLInputElement).value)).toBe("100");
    await page.click('[data-live2d-body="talk"]');
    expect(await page.$eval("[data-live2d-current]", (el) => el.textContent)).toContain("talk");

    // A clip with a loop_start event keeps looping its authored segment after
    // the intro instead of snapping to the wait idle.
    await page.click('[data-live2d-body="dance"]');
    await settle(2400); // past the clip's end
    expect(await page.$eval("[data-live2d-current]", (el) => el.textContent)).toContain("dance");
    expect(await page.$(".live2d canvas")).not.toBeNull();

    // A skill clip has no loop_start: it plays once and holds its last frame
    // (no loop back to wait).
    await page.click('[data-live2d-body="skill1"]');
    await settle(1400); // past the clip's end
    expect(await page.$eval("[data-live2d-current]", (el) => el.textContent)).toContain("skill1");
    expect(await page.$(".live2d canvas")).not.toBeNull();
    // The one-shot body must settle into a live loop afterwards: the track
    // keeps advancing instead of holding its last frame (no Preanim needed).
    await page.evaluate(() => {
      (window as unknown as { __spineProbe?: boolean }).__spineProbe = true;
    });
    await settle(1600);
    const skillTime = Number(
      await page.$eval("canvas.client_char_spine", (canvas) => (canvas as HTMLElement).dataset.spineTime),
    );
    await settle(800);
    const skillTimeLater = Number(
      await page.$eval("canvas.client_char_spine", (canvas) => (canvas as HTMLElement).dataset.spineTime),
    );
    expect(skillTimeLater).not.toBe(skillTime);

    // Sprites keep the classic Position behavior: their slot itself moves.
    await page.click("[data-live2d-clear]");
    await page.waitForFunction(() =>
      document.querySelector("[data-live2d-current]")?.textContent?.toLowerCase().includes("no costume picked"),
    );
    await say(page, "sprites move");
    await page.waitForFunction(() => (document.getElementById("client_def_char") as HTMLElement).style.top === "15%");
  }, 90000);

  test("Live2D pairing: the partner's persona rides paired_emote", async () => {
    const a = await openClient(browser, server, { stubs: costumeStubs() });
    watchPage(a);
    await joinAs(a, "Phoenix");
    const b = await openClient(browser, server, { stubs: costumeStubs() });
    watchPage(b);
    await joinAs(b, "Edgeworth");

    // B picks a costume and speaks once: their persona payload becomes the
    // "last emote" the demo server relays as paired_emote.
    await b.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
    await b.click('[data-tab="live2d"]');
    await b.waitForFunction(() => document.querySelectorAll("[data-live2d-idol] option").length > 1);
    await b.select("[data-live2d-idol]", "26");
    await b.waitForFunction(() => document.querySelectorAll("[data-live2d-costume]").length >= 1);
    await b.click('[data-live2d-costume="stand"]');
    await b.waitForSelector('[data-live2d-body="talk"]', { timeout: 45000 });
    await b.click('[data-live2d-body="dance"]');
    await say(b, "persona first");
    expect(wires(b).some((line) => line.startsWith("C: MS#") && line.includes("sc:"))).toBe(true);

    // A pairs with B through the Players panel and speaks as a plain sprite:
    // the pair slot must now render B's persona from paired_emote.
    await a.$eval('[data-tab="players"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
    await a.click('[data-tab="players"]');
    await a.waitForFunction(() =>
      [...document.querySelectorAll("li.player")].some((row) => row.textContent?.includes("Edgeworth")),
    );
    await a.evaluate(() => {
      // Earlier tests leave players connected; pair with B's row by name.
      const row = [...document.querySelectorAll("li.player")].find((r) => r.textContent?.includes("Edgeworth"));
      const button = [...(row?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "Pair");
      if (!button) throw new Error("no Pair button on the Edgeworth row");
      (button as HTMLElement).click();
    });
    await say(a, "paired hello");
    await a.waitForSelector("#client_def_pair_char > canvas.client_char_spine", { timeout: 45000 });
    // The pair keeps its owner's chosen body looped (never substituted).
    await a.evaluate(() => {
      (window as unknown as { __spineProbe?: boolean }).__spineProbe = true;
    });
    await a.waitForFunction(() => {
      const canvas = document.querySelector("#client_def_pair_char > canvas.client_char_spine") as HTMLElement | null;
      return canvas?.dataset.spineAnim === "dance";
    });
    const pairTime = Number(
      await a.$eval("#client_def_pair_char > canvas.client_char_spine", (canvas) => (canvas as HTMLElement).dataset.spineTime),
    );
    await settle(800);
    const pairTimeLater = Number(
      await a.$eval("#client_def_pair_char > canvas.client_char_spine", (canvas) => (canvas as HTMLElement).dataset.spineTime),
    );
    expect(pairTimeLater).not.toBe(pairTime);
    // The pair slot stays frozen and its idle sprite stayed blank behind the
    // canvas; the speaker still shows its normal sprite.
    expect(await a.$eval("#client_def_pair_char", (el) => (el as HTMLElement).style.top)).toBe("0%");
    expect(await a.$eval("#client_def_pair_img", (el) => (el as HTMLImageElement).src.slice(0, 5))).toBe("data:");
    expect(await a.$eval("#client_def_char_img", (el) => (el as HTMLImageElement).src.startsWith("data:"))).toBe(false);
    // The pair player sees their own persona in A's message too.
    await b.waitForSelector("#client_def_pair_char > canvas.client_char_spine", { timeout: 45000 });

    // Live2D speaker + Live2D pair: both slots get their own canvas.
    await a.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
    await a.click('[data-tab="live2d"]');
    await a.waitForFunction(() => document.querySelectorAll("[data-live2d-costume]").length >= 1);
    await a.click('[data-live2d-costume="stand"]');
    await a.waitForSelector('[data-live2d-body="talk"]', { timeout: 45000 });
    await say(a, "both live2d");
    await a.waitForSelector("#client_def_char > canvas.client_char_spine", { timeout: 45000 });
    await a.waitForFunction(() => document.querySelectorAll("canvas.client_char_spine").length >= 2);
  }, 90000);

  test("the offset preview ghosts the streamed costume with its zoom", async () => {
    const page = await openClient(browser, server, { stubs: costumeStubs() });
    watchPage(page);
    await joinAs(page, "Phoenix");
    await page.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
    await page.click('[data-tab="live2d"]');
    await page.waitForFunction(() => document.querySelectorAll("[data-live2d-costume]").length >= 1);
    await page.click('[data-live2d-costume="stand"]');
    await page.waitForSelector('[data-live2d-body="talk"]', { timeout: 45000 });
    await page.$eval("[data-live2d-zoom]", (el) => {
      const input = el as HTMLInputElement;
      input.value = "150";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Holding the Position pad shows the ghost; for a persona it must be the
    // actual spine costume, framed at the persona's zoom. Vertical offsets are
    // locked by default, so unlock Y before dragging.
    await page.evaluate(() => {
      const field = [...document.querySelectorAll("label.check")].find((l) => l.textContent?.trim() === "Lock Y");
      const input = field!.querySelector("input")!;
      if (input.checked) input.click();
    });
    await page.$eval('[aria-label="Sprite offset"]', (el) => el.scrollIntoView({ block: "center" }));
    const pad = await page.$eval('[aria-label="Sprite offset"]', (el) => {
      const rect = el.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    });
    await page.mouse.move(pad.left + pad.width / 2, pad.top + pad.height / 2);
    await page.mouse.down();
    await page.waitForSelector('[data-offset-ghost="spine"]', { timeout: 45000 });
    await page.waitForFunction(
      () => document.querySelector('[data-offset-ghost="spine"] canvas')?.getAttribute("data-ghost-ready") === "true",
      { timeout: 45000 },
    );
    // Slide to a real offset (down-left). The rig must pan inside the canvas,
    // never slide its drawing edge into the character (the old lobotomy cut).
    await page.mouse.move(pad.left + pad.width * 0.25, pad.top + pad.height * 0.7, { steps: 8 });
    await page.waitForFunction(() => {
      const text = document.querySelector(".ghost-layer .readout")?.textContent ?? "";
      const match = /(-?\d+)%, (-?\d+)%/.exec(text);
      return !!match && Number(match[1]) < -20 && Number(match[2]) > 10;
    });
    const coverage = await page.evaluate(() => {
      const canvas = document.querySelector('[data-offset-ghost="spine"] canvas');
      const win = document.getElementById("client_gamewindow");
      if (!canvas || !win) return null;
      const c = canvas.getBoundingClientRect();
      const w = win.getBoundingClientRect();
      return {
        dx: Math.abs(c.left - w.left),
        dy: Math.abs(c.top - w.top),
        dw: Math.abs(c.width - w.width),
        dh: Math.abs(c.height - w.height),
      };
    });
    console.log("ghost coverage", JSON.stringify(coverage));
    mkdirSync("e2e-artifacts", { recursive: true });
    await page.screenshot({ path: "e2e-artifacts/spine-ghost-offset.png" });
    expect(coverage).not.toBeNull();
    expect(coverage!.dx).toBeLessThan(2);
    expect(coverage!.dy).toBeLessThan(2);
    expect(coverage!.dw).toBeLessThan(2);
    expect(coverage!.dh).toBeLessThan(2);
    const readout = await page.$eval(".ghost-layer .readout", (el) => el.textContent ?? "");
    expect(readout).toContain("zoom 150%");
    expect(
      await page.$eval('[data-offset-ghost="spine"] canvas', (el) => (el as HTMLCanvasElement).width),
    ).toBeGreaterThan(0);
    // Release: the ghost disappears again.
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector(".ghost-layer"));
  }, 90000);

  test("the Live2D preview updates the sent zoom/offset and shows the viewport ghost", async () => {
    const page = await openClient(browser, server, { stubs: costumeStubs() });
    watchPage(page);
    await joinAs(page, "Phoenix");
    await page.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
    await page.click('[data-tab="live2d"]');
    await page.waitForFunction(() => document.querySelectorAll("[data-live2d-costume]").length >= 1);
    await page.click('[data-live2d-costume="stand"]');
    await page.waitForSelector('[data-live2d-body="talk"]', { timeout: 45000 });
    await page.$eval("[data-live2d-zoom]", (el) => {
      const input = el as HTMLInputElement;
      input.value = "165";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForFunction(
      () => Number((document.querySelector("[data-live2d-preview]") as HTMLElement).dataset.live2dPreviewZoom) === 165,
    );

    const previewState = () =>
      page.$eval("[data-live2d-preview]", (el) => {
        const data = (el as HTMLElement).dataset;
        return {
          zoom: Number(data.live2dPreviewZoom ?? ""),
          x: Number(data.live2dPreviewX ?? ""),
          y: Number(data.live2dPreviewY ?? ""),
        };
      });
    expect(await previewState()).toEqual({ zoom: 165, x: 0, y: 0 });

    await page.$eval("[data-live2d-preview]", (el) => el.scrollIntoView({ block: "center" }));
    const shapes = await page.evaluate(() => {
      const stage = document.querySelector(".viewport-frame")!.getBoundingClientRect();
      const preview = document.querySelector("[data-live2d-preview]")!.getBoundingClientRect();
      return { stage: stage.width / stage.height, preview: preview.width / preview.height };
    });
    expect(Math.abs(shapes.preview - shapes.stage)).toBeLessThan(0.02);
    const rect = await page.$eval("[data-live2d-preview]", (el) => {
      const box = el.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, height: box.height };
    });
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    // Wheel over the preview changes the zoom that will be sent.
    await page.mouse.move(cx, cy);
    await page.mouse.wheel({ deltaY: -240 });
    await page.waitForFunction(
      () => Number((document.querySelector("[data-live2d-preview]") as HTMLElement).dataset.live2dPreviewZoom) > 165,
    );
    const sentZoom = (await previewState()).zoom;
    expect(Number(await page.$eval("[data-live2d-zoom]", (el) => (el as HTMLInputElement).value))).toBe(sentZoom);

    // Dragging changes the Position offset and shows the IC ghost.
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy - 60, { steps: 6 });
    await page.waitForFunction(
      () => Number((document.querySelector("[data-live2d-preview]") as HTMLElement).dataset.live2dPreviewY) < 0,
    );
    const dragged = await previewState();
    expect(dragged.y).toBeLessThan(0);
    expect(dragged.x).toBe(0);
    expect(await page.$(".ghost-layer")).not.toBeNull();
    expect(
      await page.$eval(".viewport-frame", (el) => el.classList.contains("offset-previewing")),
    ).toBe(true);
    // The live rig underneath is hidden while the ghost is the only animated copy.
    expect(
      await page.$eval(".viewport-frame .client_char > img", (el) => getComputedStyle(el).visibility),
    ).toBe("hidden");
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector(".ghost-layer"));

    // Reset restores both the sent position and zoom.
    await page.click("[data-live2d-view-reset]");
    await page.waitForFunction(() => {
      const data = (document.querySelector("[data-live2d-preview]") as HTMLElement).dataset;
      return data.live2dPreviewZoom === "100" && data.live2dPreviewX === "0" && data.live2dPreviewY === "0";
    });
    expect(Number(await page.$eval("[data-live2d-zoom]", (el) => (el as HTMLInputElement).value))).toBe(100);
  }, 90000);

  test("the unsent preview transform stays on the viewport rig", async () => {
    const page = await openClient(browser, server, { stubs: costumeStubs() });
    watchPage(page);
    await joinAs(page, "Phoenix");
    await page.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
    await page.click('[data-tab="live2d"]');
    await page.waitForFunction(() => document.querySelectorAll("[data-live2d-costume]").length >= 1);
    await page.click('[data-live2d-costume="stand"]');
    await page.waitForSelector('[data-live2d-body="talk"]', { timeout: 45000 });
    await say(page, "preview me");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });
    await page.waitForFunction(() => (document.querySelector("canvas.client_char_spine") as HTMLElement).dataset.spineOffsetY === "0");

    const previewState = () =>
      page.$eval("[data-live2d-preview]", (el) => {
        const data = (el as HTMLElement).dataset;
        return { zoom: Number(data.live2dPreviewZoom ?? ""), x: Number(data.live2dPreviewX ?? ""), y: Number(data.live2dPreviewY ?? "") };
      });
    const rigState = () =>
      page.$eval("canvas.client_char_spine", (el) => {
        const data = (el as HTMLElement).dataset;
        return { zoom: Number(data.spineZoom ?? ""), x: Number(data.spineOffsetX ?? ""), y: Number(data.spineOffsetY ?? "") };
      });

    await page.$eval("[data-live2d-preview]", (el) => el.scrollIntoView({ block: "center" }));
    const rect = await page.$eval("[data-live2d-preview]", (el) => {
      const box = el.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, height: box.height };
    });
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    await page.mouse.move(cx, cy);
    await page.mouse.down();
    // Many sub-percent steps: these must accumulate instead of rounding away.
    await page.mouse.move(cx, cy - 30, { steps: 60 });
    await page.waitForFunction(() => Number((document.querySelector("[data-live2d-preview]") as HTMLElement).dataset.live2dPreviewY) < 0);
    const dragged = await previewState();
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector(".ghost-layer"));
    await page.waitForFunction(() => Number((document.querySelector("canvas.client_char_spine") as HTMLElement).dataset.spineOffsetY) < 0);
    expect((await rigState()).y).toBe(dragged.y);

    const zoomBefore = (await rigState()).zoom;
    await page.mouse.move(cx, cy);
    await page.mouse.wheel({ deltaY: -240 });
    await page.waitForFunction((previous) => Number((document.querySelector("canvas.client_char_spine") as HTMLElement).dataset.spineZoom) > previous, {}, zoomBefore);

    // Lock pins the preview: wheel and drag no longer change either side.
    await page.click("[data-live2d-lock]");
    expect(await page.$eval("[data-live2d-preview]", (el) => (el as HTMLElement).dataset.live2dPreviewLocked)).toBe("true");
    const lockedPreview = await previewState();
    const lockedRig = await rigState();
    await page.mouse.move(cx, cy);
    await page.mouse.wheel({ deltaY: -240 });
    await page.mouse.down();
    await page.mouse.move(cx, cy - 60, { steps: 4 });
    await page.mouse.up();
    expect(await previewState()).toEqual(lockedPreview);
    expect(await rigState()).toEqual(lockedRig);
    expect(await page.$eval("[data-live2d-view-reset]", (el) => (el as HTMLButtonElement).disabled)).toBe(true);
    await page.click("[data-live2d-lock]");
    await page.click("[data-live2d-view-reset]");
    await page.waitForFunction(() => {
      const data = (document.querySelector("[data-live2d-preview]") as HTMLElement).dataset;
      return data.live2dPreviewZoom === "100" && data.live2dPreviewX === "0" && data.live2dPreviewY === "0";
    });
  }, 90000);

  test("pinching the Live2D preview on a phone changes the sent zoom", async () => {
    const page = await openClient(browser, server, {
      stubs: costumeStubs(),
      viewport: { width: 390, height: 844, isMobile: true, hasTouch: true },
    });
    watchPage(page);
    await joinAs(page, "Phoenix");
    await page.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
    await page.click('[data-tab="live2d"]');
    await page.waitForFunction(() => document.querySelectorAll("[data-live2d-costume]").length >= 1);
    await page.click('[data-live2d-costume="stand"]');
    await page.waitForSelector('[data-live2d-body="talk"]', { timeout: 45000 });

    await page.$eval("[data-live2d-preview]", (el) => el.scrollIntoView({ block: "center" }));
    const rect = await page.$eval("[data-live2d-preview]", (el) => {
      const box = el.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, height: box.height };
    });
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const cdp = await page.createCDPSession();
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: cx - 30, y: cy },
        { x: cx + 30, y: cy },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: cx - 75, y: cy },
        { x: cx + 75, y: cy },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

    await page.waitForFunction(
      () => Number((document.querySelector("[data-live2d-preview]") as HTMLElement).dataset.live2dPreviewZoom) > 100,
    );
    expect(
      Number(await page.$eval("[data-live2d-zoom]", (el) => (el as HTMLInputElement).value)),
    ).toBeGreaterThan(100);
  }, 90000);

  test("Live2D can be switched off, and a lost GPU context switches it off by itself", async () => {
    const page = await openClient(browser, server, { stubs: costumeStubs() });
    watchPage(page);
    await joinAs(page, "Phoenix");
    await page.$eval('[data-tab="live2d"]', (tab) => tab.scrollIntoView({ block: "nearest", inline: "center" }));
    await page.click('[data-tab="live2d"]');
    await page.waitForFunction(() => document.querySelectorAll("[data-live2d-costume]").length >= 1);
    await page.click('[data-live2d-costume="stand"]');
    await page.waitForSelector('[data-live2d-body="talk"]', { timeout: 45000 });

    // The tab's switch turns rendering off for this browser and persists it.
    await page.click("[data-live2d-toggle]");
    await page.waitForSelector("[data-live2d-off]");
    expect(await page.evaluate(() => localStorage.getItem("live2d"))).toBe("false");
    expect(await page.$(".live2d canvas")).toBeNull();

    // Messages still carry the persona; locally the default 2D sprite shows.
    await say(page, "no webgl");
    expect(
      wires(page).some((line) => line.startsWith("C: MS#") && line.includes("sc:spine/idols/stand/1040260010/")),
    ).toBe(true);
    await page.waitForFunction(() => {
      const img = document.querySelector("#client_def_char_img") as HTMLImageElement | null;
      return !!img && img.src.includes("(a)normal");
    });
    expect(await page.$("canvas.client_char_spine")).toBeNull();

    // Turning it back on renders the costume again.
    await page.click("[data-live2d-toggle]");
    await page.waitForFunction(() => localStorage.getItem("live2d") === "true");
    await say(page, "webgl again");
    await page.waitForSelector("canvas.client_char_spine", { timeout: 45000 });

    // A lost WebGL context disables rendering instead of killing the session:
    // the canvas leaves the stage and the next message renders as a sprite.
    await page.evaluate(() => {
      const canvas = document.querySelector("canvas.client_char_spine");
      if (!canvas) throw new Error("no spine canvas on stage");
      canvas.dispatchEvent(new Event("webglcontextlost"));
    });
    await page.waitForFunction(() => localStorage.getItem("live2d") === "false");
    await page.waitForSelector("[data-live2d-off]");
    await page.waitForFunction(() => !document.querySelector("canvas.client_char_spine"));
    await say(page, "still connected");
    await page.waitForFunction(() => {
      const img = document.querySelector("#client_def_char_img") as HTMLImageElement | null;
      return !!img && img.src.includes("(a)normal");
    });
    expect(await page.$("canvas.client_char_spine")).toBeNull();
  }, 120000);
});
