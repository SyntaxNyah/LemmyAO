const configIni = `
c0 = 247, 247, 247
c0_name = White
c0_talking = 1

c2 = 247, 0, 57
c2_name = Red
c2_start = ~
c2_end = ~
c2_remove = 1
c2_talking = 1

c4 = 107, 198, 247
c4_name = Blue
c4_start = (
c4_end = )
c4_remove = 0
c4_talking = 0

c5 = 107, 198, 247
c5_name = Blue
c5_start = [
c5_end = ]
c5_remove = 1
c5_talking = 0

c6 = 107, 198, 247
c6_name = Blue
c6_start = |
c6_end = |
c6_remove = 0
c6_talking = 0
`;

import { describe, it, expect } from "bun:test";
import mlConfig from "../utils/aoml";

describe("applyMarkdown", () => {
  const config = mlConfig(configIni);

  it("Should create an array of spans containing letters", () => {
    const word = `hello`;
    const actual = config.applyMarkdown(`hello`, `blue`);
    let index = 0;
    for (const element of actual) {
      expect(element.innerHTML).toBe(word[index]);
      index++;
    }
  });
  it("Should add colors based on settings", () => {
    const config = mlConfig(configIni);
    const actual = config.applyMarkdown(`(heya)`, `blue`);
    expect(actual[0].getAttribute("style")).toBe("color: rgb(107, 198, 247);");
  });
  it("Should keep a letter if remove = 0", () => {
    const config = mlConfig(configIni);

    const actual = config.applyMarkdown(`(What())Hey!`, `white`);
    const expected = `(`;
    expect(actual[5].innerHTML).toBe(expected);
  });
  it("Should remove a letter if remove = 1", () => {
    const config = mlConfig(configIni);

    const actual = config.applyMarkdown(`~What~()Hey!`, `white`);
    const expected = ``;
    expect(actual[0].innerHTML).toBe(expected);
  });
  it("Should remove a letter if remove = 1", () => {
    const config = mlConfig(configIni);

    const actual = config.applyMarkdown(`~What~()Hey!`, `white`);
    const expected = ``;
    expect(actual[0].innerHTML).toBe(expected);
  });
  it("Should keep a closing letter if remove = 0", () => {
    const config = mlConfig(configIni);

    const actual = config.applyMarkdown(`~NO[]~!`, `white`);
    const expected = ``;
    expect(actual[4].innerHTML).toBe(expected);
  });
  it("Should remove a closing letter if remove = 1", () => {
    const config = mlConfig(configIni);
    const actual = config.applyMarkdown(`~NO||~!`, `white`);
    const expected = ``;
    expect(actual[5].innerHTML).toBe(expected);
  });
});

describe("stock colour codes", () => {
  // The raw shortcuts as typed: ` green, ~ red, | orange, º yellow, № magenta, √ cyan.
  const shortcuts =
    `\`this is meant to be green\` ~this is meant to be red~ |this is meant to be orange| ` +
    "\u00bathis is meant to be yellow\u00ba \u2116this is meant to be purple\u2116 \u221athis is meant to be sky blue / cyan\u221a";

  const runs = (spans: HTMLSpanElement[]) => {
    const out: { style: string; text: string }[] = [];
    for (const span of spans) {
      const style = span.getAttribute("style") ?? "";
      const last = out[out.length - 1];
      if (last && last.style === style) last.text += span.innerHTML;
      else out.push({ style, text: span.innerHTML });
    }
    return out;
  };

  it("Should colour the raw shortcuts with stock webAO colours and hide the markers", () => {
    const actual = mlConfig("").applyMarkdown(shortcuts, "white");
    expect(runs(actual)).toEqual([
      { style: "color: rgb(0, 247, 0);", text: "this is meant to be green" },
      { style: "", text: " " },
      { style: "color: rgb(247, 0, 57);", text: "this is meant to be red" },
      { style: "", text: " " },
      { style: "color: rgb(247, 115, 57);", text: "this is meant to be orange" },
      { style: "", text: " " },
      { style: "color: rgb(247, 247, 0);", text: "this is meant to be yellow" },
      { style: "", text: " " },
      { style: "color: rgb(247, 115, 247);", text: "this is meant to be purple" },
      { style: "", text: " " },
      { style: "color: rgb(128, 247, 247);", text: "this is meant to be sky blue / cyan" },
    ]);
  });

  it("Should keep the stock bracket pairs visible and coloured", () => {
    const actual = mlConfig("").applyMarkdown("(blue) [gray]", "white");
    expect(runs(actual)).toEqual([
      { style: "color: rgb(107, 198, 247);", text: "(blue)" },
      { style: "", text: " " },
      { style: "color: rgb(160, 181, 205);", text: "[gray]" },
    ]);
  });

  it("Should use the stock codes when chat_config.ini has no colour markup", () => {
    const config = mlConfig("c0 = 247, 247, 247\nc0_name = White\nc0_talking = 1\n");
    const actual = config.applyMarkdown("~red~", "white");
    expect(actual.map((span) => span.innerHTML).join("")).toBe("red");
    expect(actual[1].getAttribute("style")).toBe("color: rgb(247, 0, 57);");
  });

  it("Should use the stock codes when no chat_config.ini was loaded", () => {
    const actual = mlConfig().applyMarkdown("\u221asky\u221a", "white");
    expect(runs(actual)).toEqual([{ style: "color: rgb(128, 247, 247);", text: "sky" }]);
  });

  it("Should use the asset host's chat_config.ini when it defines colour markup", () => {
    const custom = "c2 = 10, 20, 30\nc2_start = ~\nc2_end = ~\nc2_remove = 1\n";
    const actual = mlConfig(custom).applyMarkdown("~red~", "white");
    expect(runs(actual)).toEqual([{ style: "color: rgb(10, 20, 30);", text: "red" }]);
  });

  it("Should not throw on unbalanced markers", () => {
    const config = mlConfig("");
    expect(() => config.applyMarkdown("~open \u2116purple", "white")).not.toThrow();
    const actual = config.applyMarkdown("~open", "white");
    expect(actual.map((span) => span.innerHTML).join("")).toBe("open");
  });
});
