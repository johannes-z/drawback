---
'@drawback/ui': minor
---

New theme tokens. `--db-color-bar-active-hover` is the hover of an active control in the zoom and history bars (the open zoom menu, the pressed minimap toggle); it follows `--db-color-bar-active` and `--db-color-primary` by default. Pressed buttons in those bars, such as the grid toggle, now keep their `--db-color-primary-soft-hover` on hover instead of turning neutral. The minimap's colors are tokens too: `--db-color-minimap-background`, `-minimap-element`, `-minimap-viewport` and `-minimap-viewport-fill`. They default to the surface and primary colors, so hosts that theme those get a matching minimap; the defaults draw as before.

The help button is a bar like zoom and history (class `db-help`): same height, padding and bar colors, so the bottom row reads as one.
