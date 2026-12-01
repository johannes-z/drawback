---
'@drawback/ui': minor
---

The compact (phone) layout works on real phones and follows Excalidraw's mobile UI. `DefaultEditor` now measures itself and switches to it below 640px wide, or below 500px tall on touch devices (phones in landscape); the root carries `data-layout="compact"` (or `"regular"`), and the compact styles key on that attribute instead of a container query.

In the compact layout:

- Controls use Excalidraw's phone scale (36px buttons).
- The toolbar docks to the bottom edge and shows only hand, select, draw, eraser, a shapes button (rectangle, diamond, ellipse) and a lines button (arrow, line). A group button shows its last used tool; a tap activates it and opens a popover with the others. Everything else moves into the "more tools" menu, which opens upward; the tool lock is left out on phones. Host toolbar items stay in the row.
- The bottom controls keep only undo/redo, as subtle bare icons lined up with the toolbar's right edge: zoom (with the minimap), grid and the shortcuts help are hidden.
- Hotkey hints are hidden, on tool buttons and in menus.
- The properties and layers panels share one bottom sheet between the top bar and the bottom controls: properties open from a new style toggle (`properties-toggle`) instead of on every selection, opening one panel closes the other, and both start closed on phones even when `initialOpen` lists them.
- Safe-area insets are respected.

New: `compact` on `UiContextValue` and `UiProviderProps`, the `'properties'` panel id, the `'top-end'` popover placement and the `properties.toggle` message.

Arrowhead choices in the properties panel are icons instead of text labels (start heads point left, end heads right); their names remain as accessible labels and tooltips.
