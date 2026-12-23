---
'@drawback/ui': minor
---

The default editor's toolbar never wraps onto a second row. Where the top row is too narrow, its last tools move into the "more tools" menu one by one, ahead of the tools that are always there; only when even its first three tools do not fit does the editor take the compact layout, and it returns to the regular one once there is room. `Toolbar` takes the room it may use as `maxWidth` and reports with `onShortfall` how much it still lacks.
