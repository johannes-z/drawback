import { expect, test, type Page } from './fixtures.js';
import { canvasOrigin, createElement, editorA, openEditor } from './ui-helpers.js';

test.beforeEach(({ page }) => openEditor(page));

/** What a key types without and with Shift, by physical key (`KeyboardEvent.code`). */
type Keyboard = Readonly<Record<string, readonly [plain: string, shifted: string]>>;

/** Dead keys send `Dead` as the event's key; Chromium's layout map names some of them differently. */
const DEAD: Readonly<Record<string, string>> = { '´': "'", '^': '^' };

const letters = (swapped: Readonly<Record<string, string>> = {}): Keyboard =>
  Object.fromEntries(
    [...'abcdefghijklmnopqrstuvwxyz'].map((letter) => {
      const typed = swapped[letter] ?? letter;
      return [`Key${letter.toUpperCase()}`, [typed, typed.toUpperCase()]];
    }),
  );

const digits = (plain: string, shifted: string): Keyboard =>
  Object.fromEntries(
    [...'1234567890'].map((digit, index) => [
      `Digit${digit}`,
      [plain[index] ?? '', shifted[index] ?? ''],
    ]),
  );

const US: Keyboard = {
  ...letters(),
  ...digits('1234567890', '!@#$%^&*()'),
  Minus: ['-', '_'],
  Equal: ['=', '+'],
  BracketLeft: ['[', '{'],
  BracketRight: [']', '}'],
  Semicolon: [';', ':'],
  Quote: ["'", '"'],
  Slash: ['/', '?'],
};

const KEYBOARDS: Readonly<Record<string, Keyboard>> = {
  US,
  German: {
    ...letters({ y: 'z', z: 'y' }),
    ...digits('1234567890', '!"§$%&/()='),
    Minus: ['ß', '?'],
    Equal: ['´', '`'],
    BracketLeft: ['ü', 'Ü'],
    BracketRight: ['+', '*'],
    Semicolon: ['ö', 'Ö'],
    Quote: ['ä', 'Ä'],
    Slash: ['-', '_'],
  },
  French: {
    ...letters({ a: 'q', q: 'a', w: 'z', z: 'w' }),
    ...digits('&é"\'(-è_çà', '1234567890'),
    KeyM: [',', '?'],
    Minus: [')', '°'],
    Equal: ['=', '+'],
    BracketLeft: ['^', '¨'],
    BracketRight: ['$', '£'],
    Semicolon: ['m', 'M'],
    Quote: ['ù', '%'],
    Slash: ['!', '§'],
  },
};

/** Makes the browser report `keyboard`, as Chromium does; `undefined` removes the API. */
async function reportKeyboard(page: Page, keyboard: Keyboard | undefined): Promise<void> {
  const map =
    keyboard === undefined
      ? undefined
      : Object.entries(keyboard).map(([code, [plain]]) => [code, DEAD[plain] ?? plain]);
  await page.addInitScript((entries) => {
    Object.defineProperty(navigator, 'keyboard', {
      value:
        entries === undefined
          ? undefined
          : { getLayoutMap: () => Promise.resolve(new Map(entries as [string, string][])) },
    });
  }, map);
  await openEditor(page);
}

async function openShortcuts(page: Page): Promise<void> {
  await editorA(page).getByTestId('main-menu').click();
  await page.getByTestId('menu-item-shortcuts').click();
  await expect(page.getByTestId('shortcuts-dialog')).toBeVisible();
}

const keysOf = (page: Page, id: string) => page.getByTestId(`shortcut-${id}`).locator('kbd');

const MODIFIERS: Readonly<Record<string, 'ctrl' | 'meta' | 'alt' | 'shift'>> = {
  Ctrl: 'ctrl',
  '⌘': 'meta',
  Alt: 'alt',
  '⌥': 'alt',
  Shift: 'shift',
  '⇧': 'shift',
};

/** The key event of pressing what the help shows, e.g. `['Ctrl', 'Ä']`, on `keyboard`. */
function pressShown(keyboard: Keyboard, shown: readonly string[], mac: boolean) {
  const modifiers = { ctrl: false, meta: false, alt: false, shift: false };

  for (const key of shown.slice(0, -1)) {
    const modifier = MODIFIERS[key];

    if (modifier === undefined) {
      throw new Error(`Unknown modifier "${key}".`);
    }

    modifiers[modifier] = true;
  }

  const label = shown.at(-1);

  if (label === undefined) {
    throw new Error('A shortcut shows at least one key.');
  }

  const named = { '←↑→↓': 'ArrowUp', '↑': 'ArrowUp', '↓': 'ArrowDown' }[label] ?? label;

  if (/^[A-Z]\w+$/.test(named)) {
    return { key: named, code: named, modifiers };
  }

  // Digits are printed on the number keys even where typing them needs Shift.
  const keys = Object.entries(keyboard);
  const code = /^\d$/.test(label)
    ? `Digit${label}`
    : (keys.find(([, [plain]]) => plain.toUpperCase() === label) ??
        keys.find(([, [, shifted]]) => shifted === label))?.[0];

  if (code === undefined) {
    return undefined;
  }

  const typing = keyboard[code];

  if (typing === undefined) {
    throw new Error(`The keyboard has no ${code} key.`);
  }

  const [plain, shifted] = typing;

  if (plain.toUpperCase() !== label && shifted === label && !/^\d$/.test(label)) {
    modifiers.shift = true;
  }

  // Option types another character on Macs, e.g. "Ω" for Option+Z.
  const typed = mac && modifiers.alt ? 'Ω' : modifiers.shift ? shifted : plain;
  return { key: typed in DEAD || typed === '`' || typed === '¨' ? 'Dead' : typed, code, modifiers };
}

test.describe('shortcut reference', () => {
  for (const [name, keyboard, mac] of [
    ...Object.entries(KEYBOARDS).map((entry) => [...entry, false] as const),
    ['US Mac', US, true] as const,
  ]) {
    test(`every shortcut it shows works on a ${name} keyboard`, async ({ page }) => {
      await page.addInitScript(
        (platform) => {
          Object.defineProperty(navigator, 'platform', { value: platform });
          Object.defineProperty(navigator, 'userAgentData', { value: undefined });
        },
        mac ? 'MacIntel' : 'Linux x86_64',
      );
      await reportKeyboard(page, keyboard);
      await openShortcuts(page);
      const rows = await page.locator('.db-shortcut-row').evaluateAll((elements) =>
        elements.map((row) => ({
          id: (row.getAttribute('data-testid') ?? '').replace(/^shortcut-/, ''),
          shortcuts: [...row.querySelectorAll('.db-shortcut-keys')].map((keys) =>
            [...keys.querySelectorAll('kbd')].map((key) => key.textContent ?? ''),
          ),
        })),
      );
      expect(rows.length).toBeGreaterThan(40);
      expect(rows.flatMap((row) => row.shortcuts.flat()).includes('⌘')).toBe(mac);
      const presses = rows.flatMap(({ id, shortcuts }) =>
        shortcuts.map((shown) => ({
          id,
          shown: shown.join(' '),
          event: pressShown(keyboard, shown, mac),
        })),
      );
      const broken = await page.evaluate((list) => {
        const { editor } = window.__defaultEditor;
        return list.flatMap(({ id, shown, event }) => {
          const bindings =
            event === undefined
              ? []
              : editor.input.keymap.match({
                  type: 'keydown',
                  key: event.key,
                  code: event.code,
                  repeat: false,
                  modifiers: { ...event.modifiers, mod: false },
                  timestamp: 0,
                });
          const runs = bindings.map(({ commandId, args }) =>
            commandId === 'core.tool.activate' ? (args as { id: string }).id : commandId,
          );
          return runs.includes(id) ? [] : [`${id}: ${shown} runs ${runs.join(', ') || 'nothing'}`];
        });
      }, presses);
      expect(rows.filter((row) => row.shortcuts.length === 0).map((row) => row.id)).toEqual([]);
      expect(broken).toEqual([]);
    });
  }

  test('shows German keys on German keyboards', async ({ page }) => {
    await reportKeyboard(page, KEYBOARDS.German);
    await openShortcuts(page);
    const mod = /^(Ctrl|⌘)$/;
    const alt = /^(Alt|⌥)$/;
    const shift = /^(Shift|⇧)$/;
    await expect(keysOf(page, 'core.grid.toggle')).toHaveText([mod, 'Ä']);
    await expect(keysOf(page, 'core.snapping.toggle')).toHaveText([mod, shift, 'Ä']);
    await expect(keysOf(page, 'core.zoomIn')).toHaveText([mod, '+', mod, '´']);
    await expect(keysOf(page, 'core.zoomOut')).toHaveText([mod, '-']);
    await expect(keysOf(page, 'core.bringForward')).toHaveText([mod, '↑']);
    await expect(keysOf(page, 'core.sendBackward')).toHaveText([mod, 'Ü', mod, '↓']);
    await expect(keysOf(page, 'ui.canvasProperties.toggle')).toHaveText([alt, '-']);
    await expect(keysOf(page, 'core.undo')).toHaveText([mod, 'Z']);
  });

  test('is fully translated to German', async ({ page }) => {
    await openShortcuts(page);
    const labels = () => page.locator('.db-shortcut-row dt').allInnerTexts();
    const english = await labels();
    await page.keyboard.press('Escape');
    await editorA(page).getByTestId('main-menu').click();
    await page.getByTestId('main-menu-popover').getByTestId('language').selectOption('de');
    await expect(page.getByTestId('menu-item-shortcuts')).toContainText('Tastenkürzel');
    await page.getByTestId('menu-item-shortcuts').click();
    await expect(page.getByTestId('shortcut-core.undo').locator('dt')).toHaveText('Rückgängig');
    const german = await labels();
    expect(german).toHaveLength(english.length);
    // Words that are the same in both languages.
    expect(german.filter((label) => english.includes(label))).toEqual(['Ellipse', 'Text']);
    await expect(page.getByTestId('shortcut-core.rectangle')).toContainText('oder');
  });
});

test('tooltips and the context menu show German keys', async ({ page }) => {
  await reportKeyboard(page, KEYBOARDS.German);
  await expect(editorA(page).getByTestId('grid-toggle')).toHaveAttribute('title', /(Ctrl\+|⌘)Ä/);
  await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 120, h: 80 });
  const canvas = await canvasOrigin(page);
  const menu = page.getByTestId('context-menu');
  await page.mouse.click(canvas.x + 600, canvas.y + 500, { button: 'right' });
  await expect(menu.getByTestId('menu-item-core.grid.toggle')).toContainText(/(Ctrl\+|⌘)Ä/);
  await page.keyboard.press('Escape');
  // The edge: the rectangle has no fill.
  await page.mouse.click(canvas.x + 300, canvas.y + 240, { button: 'right' });
  await expect(menu.getByTestId('menu-item-core.bringForward')).toContainText(/(Ctrl\+|⌘)↑/);
  await expect(menu.getByTestId('menu-item-core.sendBackward')).toContainText(/(Ctrl\+|⌘)Ü/);
});

test('German key presses run their shortcuts', async ({ page }) => {
  await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 120, h: 80 });
  const state = () =>
    page.evaluate(() => {
      const { editor } = window.__defaultEditor;
      return {
        grid: editor.grid.visible(),
        zoom: editor.viewport.get().zoom,
        elements: editor.elements.query().length,
        tool: editor.tools.active(),
      };
    });
  const press = (key: string, code: string, modifiers: Readonly<Record<string, boolean>> = {}) =>
    editorA(page)
      .getByTestId('canvas-root')
      .evaluate(
        (root, init) =>
          !root.dispatchEvent(
            new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
          ),
        { key, code, ...modifiers },
      );
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const mod = { [mac ? 'metaKey' : 'ctrlKey']: true };
  const before = await state();

  // Handled keys are kept from the browser, which would zoom the page with Ctrl++.
  expect(await press('ä', 'Quote', mod)).toBe(true);
  expect((await state()).grid).toBe(!before.grid);
  expect(await press('+', 'BracketRight', mod)).toBe(true);
  await expect.poll(async () => (await state()).zoom).toBeGreaterThan(before.zoom);
  await press('r', 'KeyR');
  expect((await state()).tool).toBe('core.rectangle');
  await press('v', 'KeyV');
  await press('a', 'KeyA', mod);
  await press('Delete', 'Delete');
  expect((await state()).elements).toBe(0);
  // Z is where US keyboards have Y: undo, not redo.
  await press('z', 'KeyY', mod);
  expect((await state()).elements).toBe(1);
  await press('y', 'KeyZ', { ctrlKey: true });
  expect((await state()).elements).toBe(0);
});

test.describe('without a reported keyboard layout', () => {
  const press = (page: Page, key: string, code: string) =>
    page.evaluate((init) => void window.dispatchEvent(new KeyboardEvent('keydown', init)), {
      key,
      code,
    });

  test.describe('in Austria', () => {
    test.use({ timezoneId: 'Europe/Vienna' });

    test('shows German keys until Z tells otherwise', async ({ page }) => {
      await reportKeyboard(page, undefined);
      await openShortcuts(page);
      await expect(keysOf(page, 'core.grid.toggle').last()).toHaveText('Ä');
      await press(page, 'z', 'KeyZ');
      await expect(keysOf(page, 'core.grid.toggle').last()).toHaveText("'");
    });
  });

  test.describe('elsewhere', () => {
    test.use({ timezoneId: 'America/New_York' });

    test('shows US keys until Z tells otherwise', async ({ page }) => {
      await reportKeyboard(page, undefined);
      await openShortcuts(page);
      await expect(keysOf(page, 'core.grid.toggle').last()).toHaveText("'");
      await press(page, 'z', 'KeyY');
      await expect(keysOf(page, 'core.grid.toggle').last()).toHaveText('Ä');
    });

    test('Z also corrects a US layout reported for privacy', async ({ page }) => {
      await reportKeyboard(page, KEYBOARDS.US);
      await openShortcuts(page);
      await expect(keysOf(page, 'core.grid.toggle').last()).toHaveText("'");
      await press(page, 'z', 'KeyY');
      await expect(keysOf(page, 'core.grid.toggle').last()).toHaveText('Ä');
    });
  });
});

test('shortcuts work after using buttons, menus and dialogs with the mouse', async ({ page }) => {
  const gridVisible = () => page.evaluate(() => window.__defaultEditor.editor.grid.visible());
  const expectToggle = async () => {
    const before = await gridVisible();
    // The key is "Ä" on German keyboards.
    await page.keyboard.press('ControlOrMeta+Quote');
    expect(await gridVisible()).toBe(!before);
  };
  const dialog = page.getByTestId('shortcuts-dialog');
  const help = editorA(page).getByTestId('help');

  await editorA(page).getByTestId('grid-toggle').click();
  await expectToggle();
  await help.click();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expectToggle();
  await help.click();
  await page.mouse.click(5, 450);
  await expect(dialog).toHaveCount(0);
  await expectToggle();
  await editorA(page).getByTestId('main-menu').click();
  await page.getByTestId('menu-item-shortcuts').click();
  await page.keyboard.press('Escape');
  await expectToggle();
});
