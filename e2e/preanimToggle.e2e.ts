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

/** The per-message Preanim box in the Emote options row. */
const preanimBox = (page: Page) =>
  page.evaluate(() => {
    const label = [...document.querySelectorAll("label.check")].find((l) => l.textContent?.trim() === "Preanim");
    const input = label?.querySelector("input") as HTMLInputElement | undefined;
    return input ? { checked: input.checked, disabled: input.disabled } : null;
  });

const waitForBox = (page: Page, want: { checked: boolean; disabled: boolean }) =>
  page.waitForFunction(
    (expected) => {
      const label = [...document.querySelectorAll("label.check")].find((l) => l.textContent?.trim() === "Preanim");
      const input = label?.querySelector("input") as HTMLInputElement | undefined;
      return !!input && input.checked === expected.checked && input.disabled === expected.disabled;
    },
    {},
    want,
  );

/** Clicks the persistent "Disable preanim" button in the Emote options row. */
const toggle = (page: Page, on: boolean) =>
  page.evaluate((want) => {
    const label = [...document.querySelectorAll("label.check")].find((l) => l.textContent?.trim() === "Disable preanim");
    const input = label?.querySelector("input") as HTMLInputElement | undefined;
    if (!input) throw new Error("Disable preanim toggle not found");
    if (input.checked !== want) input.click();
  }, on);

describe("disable preanimations", () => {
  test("the emote-options button greys the per-message box and keeps it off across emote switches", async () => {
    const page = await openClient(browser, server);
    await joinAs(page, "Phoenix");
    await page.waitForFunction(() => !document.querySelector(".sheet"));

    const placement = await page.evaluate(() => {
      const label = [...document.querySelectorAll("label.check")].find((l) => l.textContent?.trim() === "Disable preanim");
      if (!label) return null;
      const options = label.closest(".options");
      return {
        className: label.className,
        emoteOptions: options?.closest("section")?.querySelector("h3")?.textContent?.trim() === "Emote options",
        last: options?.lastElementChild === label,
      };
    });
    expect(placement).toEqual({ className: "check", emoteOptions: true, last: true });

    // Picking a preanim emote ticks the per-message box, as before.
    await (await page.$$(".emotes .tile"))[1].click();
    await waitForBox(page, { checked: true, disabled: false });

    await toggle(page, true);
    await waitForBox(page, { checked: false, disabled: true });
    expect(await page.evaluate(() => localStorage.getItem("preanimDisabled"))).toBe("true");

    // Switching sprites must not turn it back on.
    await (await page.$$(".emotes .tile"))[0].click();
    await (await page.$$(".emotes .tile"))[1].click();
    await settle(100);
    expect(await preanimBox(page)).toEqual({ checked: false, disabled: true });
  });

  test("restores the opt-out from storage and can be switched back off", async () => {
    const page = await openClient(browser, server, { storage: { preanimDisabled: "true" } });
    await joinAs(page, "Phoenix");
    await page.waitForFunction(() => !document.querySelector(".sheet"));

    const stored = await page.evaluate(() => {
      const label = [...document.querySelectorAll("label.check")].find((l) => l.textContent?.trim() === "Disable preanim");
      return (label?.querySelector("input") as HTMLInputElement | undefined)?.checked;
    });
    expect(stored).toBe(true);
    expect(await preanimBox(page)).toEqual({ checked: false, disabled: true });

    await toggle(page, false);
    await waitForBox(page, { checked: false, disabled: false });
    expect(await page.evaluate(() => localStorage.getItem("preanimDisabled"))).toBe("false");

    // With the opt-out off, emote selection auto-ticks the box again.
    await (await page.$$(".emotes .tile"))[1].click();
    await waitForBox(page, { checked: true, disabled: false });
  });
});
