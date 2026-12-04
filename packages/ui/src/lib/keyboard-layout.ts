/** Unshifted characters by physical key (`KeyboardEvent.code`). */
type KeyboardLayout = ReadonlyMap<string, string>;

const GERMAN: KeyboardLayout = new Map([
  ['Backquote', '^'],
  ['Minus', 'ß'],
  ['Equal', '´'],
  ['BracketLeft', 'ü'],
  ['BracketRight', '+'],
  ['Semicolon', 'ö'],
  ['Quote', 'ä'],
  ['Backslash', '#'],
  ['Comma', ','],
  ['Period', '.'],
  ['Slash', '-'],
  ['KeyY', 'z'],
  ['KeyZ', 'y'],
]);

/** Physical keys of punctuation shortcuts; the keymap falls back to them on other layouts. */
const CODES: Readonly<Record<string, string>> = {
  '`': 'Backquote',
  '-': 'Minus',
  '=': 'Equal',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  ';': 'Semicolon',
  "'": 'Quote',
  '\\': 'Backslash',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
};

const listeners = new Set<() => void>();
let layout: KeyboardLayout | undefined;

function update(next: KeyboardLayout | undefined): void {
  if (next !== layout) {
    layout = next;
    listeners.forEach((listener) => listener());
  }
}

/** Only Chromium reports the layout (on secure pages); elsewhere guess until Y or Z is pressed. */
async function detect(): Promise<void> {
  const { keyboard } = navigator as Navigator & {
    readonly keyboard?: { getLayoutMap(): Promise<KeyboardLayout> };
  };
  const map = new Map(await keyboard?.getLayoutMap().catch(() => undefined));

  // Chromium reports the dead key "´" as an apostrophe, which can't be typed there.
  if (map.get('Equal') === "'") {
    map.set('Equal', '´');
  }

  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  update(
    map.size > 0 ? map : /^Europe\/(Berlin|Busingen|Vienna)$/.test(timeZone) ? GERMAN : undefined,
  );
}

/** German keyboards swap Y and Z; some browsers report a US layout to everyone for privacy. */
function onKeyDown({ code, key }: KeyboardEvent): void {
  if (code === 'KeyY' || code === 'KeyZ') {
    const pressed = key.toLowerCase();

    if (pressed !== (layout?.get(code) ?? code.slice(3).toLowerCase())) {
      update(pressed === GERMAN.get(code) ? GERMAN : undefined);
    }
  }
}

export function subscribeKeyboardLayout(listener: () => void): () => void {
  listeners.add(listener);

  if (listeners.size === 1) {
    window.addEventListener('keydown', onKeyDown, true);
    void detect();
  }

  return () => {
    listeners.delete(listener);

    if (listeners.size === 0) {
      window.removeEventListener('keydown', onKeyDown, true);
    }
  };
}

export const keyboardLayout = (): KeyboardLayout | undefined => layout;

const ARROWS: Readonly<Record<string, string>> = { ArrowUp: '↑', ArrowDown: '↓' };

/** Modifiers and key of a shortcut, whose key can be `+` itself. */
export const shortcutParts = (shortcut: string): string[] =>
  shortcut.endsWith('++') ? [...shortcut.slice(0, -2).split('+'), '+'] : shortcut.split('+');

/**
 * Whether a shortcut is worth showing: `Mod++` zooms in, so it isn't also the German keyboard's
 * `Mod+]`, and `Mod+Shift+=` is just how US keyboards type it.
 */
export function isShownShortcut(shortcut: string): boolean {
  const parts = shortcutParts(shortcut);
  const label = [...parts.slice(0, -1), keyLabel(parts.at(-1) ?? '', parts.includes('Shift'))].join(
    '+',
  );
  return shortcut !== 'Mod+Shift+=' && (label !== 'Mod++' || shortcut === 'Mod++');
}

/** What the user's keyboard shows on the key that triggers a shortcut's `key`. */
export function keyLabel(key: string, shift = false): string {
  if (key in ARROWS) {
    return ARROWS[key] ?? key;
  }

  const code = CODES[key];

  // With Shift, the key that types the character types another one.
  if (
    layout === undefined ||
    code === undefined ||
    (!shift && [...layout.values()].includes(key))
  ) {
    return key;
  }

  const label = layout.get(code) ?? key;
  // "ß" has no single uppercase letter.
  return label.toUpperCase().length === 1 ? label.toUpperCase() : label;
}
