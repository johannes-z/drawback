---
'@drawback/ui': minor
---

Excalidraw-style color controls for stroke, background, text color and the canvas background.

- `ColorField` shows five quick picks and a current-color button that opens the new `ColorPicker`.
- `ColorPicker` has a 5×3 color grid with q–t, a–g and z–b hotkeys, a shades row (Shift+1–5; none for transparent, white and black) and a hex code input with a pipette that picks a color from anywhere on screen (the browser's EyeDropper; Chromium only, so the button is hidden elsewhere).
- `ColorField` takes `kind: 'stroke' | 'background'` to choose the grid's default shade (darkest for strokes, light for backgrounds).
- The open-color palette and helpers are exported: `COLOR_GRID`, `COLOR_SHADES`, `DEFAULT_SHADE`, `familyColor`, `familyOf` and `normalizeHex`.
- `STROKE_COLORS` and `FILL_COLORS` now hold Excalidraw's five quick picks; grape was dropped.
- Transparent shows as a checkerboard.
- `Popover` now focuses its content once it is positioned, which fixes keyboard focus on open. It prefers an element marked `data-autofocus`.
