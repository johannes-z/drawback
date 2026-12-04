# Input, commands and shortcuts

All interaction flows through `editor.input.dispatch()`. The browser adapter in `@drawback/canvas` translates DOM events; tests, custom hosts and other renderers can dispatch the same normalized events directly.

```ts
import { createEditor } from '@drawback/core';
import { detectPlatform, mountCanvas } from '@drawback/canvas';

const editor = createEditor({ platform: detectPlatform() });
mountCanvas(editor, container);

editor.input.dispatch({
  type: 'pointerdown',
  pointerId: 1,
  pointerType: 'mouse',
  button: 0,
  screen: { x: 10, y: 10 },
});
```

## Router order

1. Text editing session (reserved for M7)
2. HTML element views (events inside interactive views are not dispatched)
3. Navigation overrides: middle-button drag, Space+drag, wheel/trackpad, pinch, two-finger touch
4. Selection handles and custom element handles (tools with `selection: true`)
5. Custom element `interactions`
6. Active tool
7. Pan fallback when the active tool returns `'pass'`

A pointer sequence stays with the stage that consumed `pointerdown`. The drag threshold (`input.configure({ dragThreshold })`, default 3 screen px) and double clicks (`doubleClickTime`, `doubleClickDistance`) are evaluated in core.

## Commands

Commands are named actions used by shortcuts and UI. Built-ins live under `core.*`: `undo`, `redo`, `selectAll`, `clearSelection`, `delete`, `duplicate`, `flipHorizontal`, `flipVertical`, `nudge`, `align`, `distribute`, `cancel`, `tool.activate`, `tool.toggleLock`, `zoomIn`, `zoomOut`, `resetZoom`, `zoomToFit`, `zoomToSelection`.

```ts
editor.commands.register({
  id: 'app.stamp',
  label: 'Stamp',
  run: () => stamp(),
  canRun: () => editor.selection.get().length > 0,
});
editor.commands.execute('core.align', { edge: 'left' });
```

Commands with a label and a shortcut are listed in the default UI's shortcut reference. Give them a `category` to put them in a section with that title; every category gets its own.

## Shortcuts

```ts
editor.input.keymap.bind('Mod+Shift+S', 'app.stamp');
editor.input.keymap.unbind('Mod+D');
editor.input.keymap.conflicts();
editor.input.setEnabled({ shortcuts: false });
```

- `Mod` means Meta on macOS and Ctrl elsewhere, detected in the browser or set with `createEditor({ platform })`.
- Bindings match the produced key first and fall back to the physical key, so shortcuts keep working on non-Latin layouts and `Shift+1` matches on any layout. The default UI labels punctuation keys for the user's layout, e.g. `Ctrl+Ä` for `Mod+'` on a German keyboard.
- Repeated keydown events only trigger bindings created with `{ repeat: true }` (nudges, undo/redo, zoom).
- The browser adapter only listens on the focused editor root and ignores events from inputs, textareas, selects and contenteditable elements. Hosts with their own shortcut system can disable editor shortcuts and call `editor.commands.execute()`.
- `createEditor({ defaultShortcuts: false })` starts with an empty keymap; tool shortcuts are still registered by their tool definitions.

| Shortcut                   | Command                                           |
| -------------------------- | ------------------------------------------------- |
| V / 1                      | Selection tool                                    |
| H                          | Hand tool                                         |
| R / 2, D / 3, O / 4        | Rectangle, diamond, ellipse                       |
| Q                          | Tool lock                                         |
| Escape                     | Cancel gesture → selection tool → clear selection |
| Delete / Backspace         | Delete selection                                  |
| Mod+A, Mod+D               | Select all, duplicate                             |
| Shift+H, Shift+V           | Flip horizontal / vertical                        |
| Arrows, Shift+Arrows       | Nudge 1 / 5 units                                 |
| Mod+Z, Mod+Shift+Z, Ctrl+Y | Undo, redo                                        |
| Mod+=, Mod+-, Mod+0        | Zoom in, out, reset                               |
| Shift+1, Shift+2           | Zoom to fit / selection                           |

## Gesture modifiers

- Shift: constrain movement to an axis, keep aspect while resizing, snap rotation to 15°, square shapes while drawing.
- Alt: duplicate while dragging, resize or draw from the center.
- Ctrl/Cmd during drag is reserved for disabling snapping (M9).
