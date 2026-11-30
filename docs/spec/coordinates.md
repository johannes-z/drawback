# Coordinates and transforms

Core geometry and viewport APIs are DOM-free. The browser package converts client coordinates to the view's CSS-pixel screen space; the editor owns all other conversions.

## Spaces

- **World** is unbounded, y-down canvas space. Negative coordinates are valid, and one world unit equals one CSS pixel at zoom `1`.
- **Screen** is CSS pixels relative to the mounted view's top-left corner. It does not include device-pixel ratio.
- **Client** is the browser's pointer coordinate space. Convert it with `view.clientToScreen(clientX, clientY)` before calling core APIs.
- **Local** is an element's unrotated frame, from `(0, 0)` to `(w, h)`.

The viewport state is `{ x, y, zoom }`, where `(x, y)` is the world point at the screen origin:

```text
screen = (world - { x, y }) * zoom
world  = screen / zoom + { x, y }
```

Use `editor.viewport.screenToWorld(point)` and `worldToScreen(point)` for conversions. `visibleBounds()` returns the viewport rectangle in world coordinates. Resizing the host changes the viewport size, not the coordinate convention.

## Element transforms

`Matrix2D` uses the affine layout `{ a, b, c, d, e, f }`:

```text
x' = a*x + c*y + e
y' = b*x + d*y + f
```

`elementMatrix(element)` maps local coordinates into world coordinates. It flips around the element-frame center, rotates around that center, then translates by `(x, y)`. Rotation is in radians and is clockwise when viewed in y-down space. The viewport matrix then maps world coordinates into screen coordinates.

`editor.elements.geometry(id)` returns the definition's local `shape` and its local-to-world matrix. Custom geometry shapes should therefore be authored in local coordinates; custom hit-test callbacks receive a local point.

## Bounds and hit testing

`Box` is a world-axis-aligned box `{ minX, minY, maxX, maxY }`.

- `geometric` bounds contain the transformed shape.
- `visual` bounds include stroke width and definition padding; the spatial index uses these bounds for culling and broad-phase queries.
- `interaction` bounds are computed for an individual hit-test query using its tolerance.
- `selection` bounds default to geometric bounds and can be overridden by a definition.

`elements.bounds(id, kind?)` returns a box or `undefined`; `elements.contentBounds()` unions visible element bounds. `elements.intersecting(box)` uses world-space boxes. `elements.hitTest(point)` also takes a world point. Its `tolerance` is in world units; `screenTolerance` is in CSS pixels and is divided by the current zoom (default `8`). Results are topmost-first and exclude hidden elements and effectively hidden layers unless `includeHidden` is set.

```ts
const screen = view.clientToScreen(event.clientX, event.clientY);
const world = editor.viewport.screenToWorld(screen);
const hits = editor.elements.hitTest(world, { screenTolerance: 8, limit: 3 });
```

Use `docs/guides/custom-element.md` for defining custom geometry and `docs/guides/custom-renderer.md` for drawing it in the browser.
