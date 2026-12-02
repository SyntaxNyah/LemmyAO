import { beforeEach, describe, expect, test } from "bun:test";
import {
  isPreanimDisabled,
  restorePreanimDisabled,
  switchPreanimDisabled,
} from "../dom/switchPreanimDisabled";

const toggle = () =>
  document.getElementById("client_disablepreanim") as HTMLInputElement;
const send = () => document.getElementById("sendpreanim") as HTMLInputElement;

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = `
    <input type="checkbox" id="client_disablepreanim" />
    <input type="checkbox" id="sendpreanim" />
  `;
});

describe("switchPreanimDisabled", () => {
  test("preanimations are enabled by default", () => {
    expect(isPreanimDisabled()).toBe(false);
    restorePreanimDisabled();
    expect(toggle().checked).toBe(false);
    expect(send().disabled).toBe(false);
  });

  test("checking the setting persists the opt-out and clears the per-message box", () => {
    toggle().checked = true;
    send().checked = true;
    switchPreanimDisabled();

    expect(localStorage.getItem("preanimDisabled")).toBe("true");
    expect(isPreanimDisabled()).toBe(true);
    expect(send().checked).toBe(false);
    expect(send().disabled).toBe(true);
  });

  test("restores a stored opt-out", () => {
    localStorage.setItem("preanimDisabled", "true");
    restorePreanimDisabled();

    expect(toggle().checked).toBe(true);
    expect(send().disabled).toBe(true);
    expect(send().checked).toBe(false);
  });

  test("unchecking the setting re-enables the per-message box", () => {
    localStorage.setItem("preanimDisabled", "true");
    restorePreanimDisabled();

    toggle().checked = false;
    switchPreanimDisabled();

    expect(localStorage.getItem("preanimDisabled")).toBe("false");
    expect(isPreanimDisabled()).toBe(false);
    expect(send().disabled).toBe(false);
  });
});
