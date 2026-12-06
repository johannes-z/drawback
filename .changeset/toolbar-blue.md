---
'@drawback/canvas': patch
'@drawback/ui': patch
---

One blue everywhere: the selection, line points, zoom and history bars and the minimap toggle use the toolbar's blue instead of lilac. All floating buttons except the toolbar are the same flat bar (`.db-bar`), without gaps between active and hovered neighbors. Buttons that hosts add through `slots` get that look with `<Island className="db-bar">`; their position no longer adds it. `--db-color-bar-outline` is gone, as nothing draws that outline anymore. The help button is a `.db-bar` too; its `db-help` class is gone.
