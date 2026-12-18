
/** One AO2 chat colour code: the delimiters and the RGB colour they turn on. */
export interface ChatMarkupRule {
  start: string;
  end: string;
  rgb: readonly [number, number, number];
  /** `cN_remove = 1`: the delimiters are consumed instead of shown. */
  remove: boolean;
}

/**
 * AO2's stock `themes/default/chat_config.ini` (the AO2-Client default theme),
 * the table stock webAO reads from the asset host. Used when that file is
 * missing so the raw-text colour shortcuts always render.
 */
export const STOCK_CHAT_MARKUP: readonly ChatMarkupRule[] = [
  { start: "`", end: "`", rgb: [0, 247, 0], remove: true }, // c1 Green
  { start: "~", end: "~", rgb: [247, 0, 57], remove: true }, // c2 Red
  { start: "|", end: "|", rgb: [247, 115, 57], remove: true }, // c3 Orange
  { start: "(", end: ")", rgb: [107, 198, 247], remove: false }, // c4 Blue
  { start: "º", end: "º", rgb: [247, 247, 0], remove: true }, // c5 Yellow
  { start: "№", end: "№", rgb: [247, 115, 247], remove: true }, // c6 Magenta
  { start: "√", end: "√", rgb: [128, 247, 247], remove: true }, // c7 Cyan
  { start: "[", end: "]", rgb: [160, 181, 205], remove: false }, // c8 Gray
];

/** One colour block of chat_config.ini: `cN = r, g, b` plus its `cN_*` keys. */
interface ChatConfigEntry {
  rgb: string;
  start?: string;
  end?: string;
  remove?: string;
}

/** Splits chat_config.ini into colour blocks; blank lines end a block. */
const parseChatConfigEntries = (text: string): ChatConfigEntry[] => {
  const entries: ChatConfigEntry[] = [];
  let current: ChatConfigEntry | null = null;
  for (const rawLine of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") {
      current = null;
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (current === null) {
      current = { rgb: value };
      entries.push(current);
      continue;
    }
    const field = key.slice(key.indexOf("_") + 1);
    if (field === "start") current.start = value;
    else if (field === "end") current.end = value;
    else if (field === "remove") current.remove = value;
  }
  return entries;
};

const parseRgb = (value: string): [number, number, number] | null => {
  const parts = value.split(",").map((part) => Number(part.trim()));
  if (parts.length < 3 || parts.slice(0, 3).some((channel) => !Number.isFinite(channel))) {
    return null;
  }
  return [parts[0], parts[1], parts[2]];
};

/** The colour-code rules of a chat_config.ini; malformed blocks are skipped. */
const markupRulesFromConfig = (iniContent: string): ChatMarkupRule[] => {
  const rules: ChatMarkupRule[] = [];
  for (const entry of parseChatConfigEntries(iniContent)) {
    if (!entry.start || !entry.end) continue;
    const rgb = parseRgb(entry.rgb);
    if (!rgb) continue;
    rules.push({ start: entry.start, end: entry.end, rgb, remove: Number(entry.remove) !== 0 });
  }
  return rules;
};

const createMarkdown = (rules: readonly ChatMarkupRule[]) => {
  const identifiers = new Map<string, ChatMarkupRule>();
  const startIdentifiers = new Set<string>();
  for (const rule of rules) {
    identifiers.set(rule.start, rule);
    identifiers.set(rule.end, rule);
    startIdentifiers.add(rule.start);
  }

  const applyMarkdown = (text: string, defaultColor: string): HTMLSpanElement[] => {
    const closingStack: string[] = [];
    const colorStack: string[] = [];
    // each value in output will be an html element
    const output: HTMLSpanElement[] = [];
    for (const letter of text) {
      const currentSelector = document.createElement("span");
      const currentIdentifier = identifiers.get(letter);
      const closingLetter = closingStack[closingStack.length - 1];
      const keepChar = currentIdentifier !== undefined && !currentIdentifier.remove;
      if (closingLetter === letter) {
        const color = colorStack[colorStack.length - 1];
        currentSelector.setAttribute("style", `color: rgb(${color});`);
        closingStack.pop();
        colorStack.pop();
        if (keepChar) {
          currentSelector.innerHTML = letter;
        }
      } else if (startIdentifiers.has(letter) && currentIdentifier) {
        const color = currentIdentifier.rgb.join(", ");
        colorStack.push(color);
        closingStack.push(currentIdentifier.end);
        currentSelector.setAttribute("style", `color: rgb(${color});`);
        if (keepChar) {
          currentSelector.innerHTML = letter;
        }
      } else {
        currentSelector.innerHTML = letter;
        if (colorStack.length === 0) {
          currentSelector.className = `text_${defaultColor}`;
        } else {
          const color = colorStack[colorStack.length - 1];
          currentSelector.setAttribute("style", `color: rgb(${color});`);
        }
      }
      output.push(currentSelector);
    }
    return output;
  };
  return {
    applyMarkdown,
  };
};

/**
 * Builds the AO colour-code renderer from a `chat_config.ini` body. A config
 * without colour markup — or no config at all — falls back to the stock AO2
 * table, so the raw-text shortcuts always work.
 */
const mlConfig = (iniContent = "") => {
  const rules = markupRulesFromConfig(iniContent);
  return createMarkdown(rules.length > 0 ? rules : STOCK_CHAT_MARKUP);
};

export default mlConfig;
