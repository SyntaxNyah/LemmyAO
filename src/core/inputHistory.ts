/**
 * Recently sent IC and OOC lines for the Up/Down recall in their input bars.
 *
 * Both lists live in memory for the page session; a fresh connection clears
 * them so one session's lines never leak into the next.
 */
export type InputHistoryChannel = "ic" | "ooc";

/** How many lines each bar remembers. */
export const INPUT_HISTORY_LIMIT = 30;

const histories: Record<InputHistoryChannel, string[]> = { ic: [], ooc: [] };

/** Bumped by clearInputHistory so an open navigator drops its stale cursor. */
let generation = 0;

/** Adds a sent line, ignoring blanks and immediate repeats. */
export function recordInputHistory(channel: InputHistoryChannel, raw: string) {
  const line = raw.trim();
  const history = histories[channel];
  if (!line || history.at(-1) === line) return;
  history.push(line);
  if (history.length > INPUT_HISTORY_LIMIT) history.splice(0, history.length - INPUT_HISTORY_LIMIT);
}

/** The channel's lines, oldest first. */
export const inputHistoryEntries = (channel: InputHistoryChannel): readonly string[] => histories[channel];

/** Starts a fresh session: nothing from before a reconnect can be recalled. */
export function clearInputHistory() {
  histories.ic.length = 0;
  histories.ooc.length = 0;
  generation++;
}

export interface InputHistoryNavigator {
  /** The line one step older, or undefined when the history is empty. */
  up(current: string): string | undefined;
  /** The line one step newer, or the live draft after the newest; undefined when not browsing. */
  down(): string | undefined;
  /** Returns to the live draft without changing the input. */
  reset(): void;
  /** Whether Up/Down is walking saved lines instead of the draft. */
  readonly browsing: boolean;
}

export function createInputHistoryNavigator(channel: InputHistoryChannel): InputHistoryNavigator {
  // -1 = editing the live draft; otherwise an index into the channel's history.
  let index = -1;
  let savedDraft = "";
  let seenGeneration = generation;

  const reset = () => {
    index = -1;
    savedDraft = "";
  };

  const syncGeneration = () => {
    if (seenGeneration !== generation) {
      seenGeneration = generation;
      reset();
    }
  };

  return {
    get browsing() {
      return index >= 0;
    },
    up(current) {
      syncGeneration();
      const history = histories[channel];
      if (!history.length) {
        reset();
        return undefined;
      }
      if (index < 0) {
        savedDraft = current;
        index = history.length - 1;
      } else if (index > 0) {
        index--;
      }
      return history[index];
    },
    down() {
      syncGeneration();
      if (index < 0) return undefined;
      index++;
      const history = histories[channel];
      if (index >= history.length) {
        const draft = savedDraft;
        reset();
        return draft;
      }
      return history[index];
    },
    reset,
  };
}
