/**
 * Stands in for `matchMedia`, answering the pointer features the way a browser
 * whose primary pointer is that kind would.
 */
export function pointerMatchMedia(pointer: "fine" | "coarse" | "none"): typeof window.matchMedia {
  return ((query: string): MediaQueryList => ({
    matches: query === `(pointer: ${pointer})`,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/** Runs `fn` with the pointer stubbed, then puts the real `matchMedia` back. */
export function withPointer(pointer: "fine" | "coarse" | "none", fn: () => void) {
  const original = window.matchMedia;
  window.matchMedia = pointerMatchMedia(pointer);
  try {
    fn();
  } finally {
    window.matchMedia = original;
  }
}