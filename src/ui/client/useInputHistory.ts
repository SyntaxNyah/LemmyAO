import { nextTick } from "vue";
import {
  createInputHistoryNavigator,
  recordInputHistory,
  type InputHistoryChannel,
} from "../../core/inputHistory";

export interface InputHistoryOptions {
  channel: InputHistoryChannel;
  /** The input's current value. */
  value: () => string;
  /** Replaces the input's current value. */
  setValue: (value: string) => void;
  /** The input element, used to put the caret at the end of a recalled line. */
  input: () => HTMLInputElement | HTMLTextAreaElement | undefined;
  /** Textareas only recall on Up at the very start, leaving normal caret movement alone. */
  multiline?: boolean;
}

/**
 * Recall behavior shared by the IC and OOC bars: Up walks backwards through
 * sent lines, Down forwards to the saved draft, and Ctrl/Cmd+Z is another
 * "older" step. It is not the browser's native text undo.
 */
export function useInputHistory(options: InputHistoryOptions) {
  const navigator = createInputHistoryNavigator(options.channel);

  const atStart = () => {
    const input = options.input();
    return !input || input.selectionStart === 0;
  };
  const atEnd = () => {
    const input = options.input();
    return !input || input.selectionEnd === input.value.length;
  };
  const apply = (value: string) => {
    options.setValue(value);
    void nextTick(() => {
      const input = options.input();
      input?.setSelectionRange(value.length, value.length);
    });
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (event.isComposing) return false;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
    const undo = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z";
    const up = plain && event.key === "ArrowUp";
    const down = plain && event.key === "ArrowDown";
    if (!undo && !up && !down) return false;

    // In a textarea, Up/Down normally move between lines; only take over at the edges.
    if (options.multiline && !navigator.browsing && up && !atStart()) return false;
    if (options.multiline && !navigator.browsing && down) return false;
    if (down && navigator.browsing && !atEnd()) return false;

    const recalled = up || undo ? navigator.up(options.value()) : navigator.down();
    if (recalled === undefined) return false;
    event.preventDefault();
    apply(recalled);
    return true;
  };

  const onInput = () => navigator.reset();

  const record = (line: string) => {
    recordInputHistory(options.channel, line);
    navigator.reset();
  };

  return { onKeydown, onInput, record };
}
