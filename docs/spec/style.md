# Element style v1

`element.style` is a JSON object. Known keys are validated strictly; extension keys must be namespaced (`app.key`) and may hold any JSON value. A serialized style is limited to 4 KiB.

| Key              | Type / values                                                                                                                                                                                                           | Default                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `strokeColor`    | CSS color string (≤ 64 chars)                                                                                                                                                                                           | `#1b1b1f`                 |
| `strokeWidth`    | number ≥ 0                                                                                                                                                                                                              | `2`                       |
| `strokeStyle`    | `solid` \| `dashed` \| `dotted`                                                                                                                                                                                         | `solid`                   |
| `lineCap`        | `butt` \| `round` \| `square`                                                                                                                                                                                           | `butt`                    |
| `lineJoin`       | `miter` \| `round` \| `bevel`                                                                                                                                                                                           | `miter`                   |
| `fillColor`      | CSS color string                                                                                                                                                                                                        | `#ffffff`                 |
| `fillStyle`      | `none` \| `solid` \| `hachure` \| `cross-hatch` \| namespaced pattern id                                                                                                                                                | `none`                    |
| `fillWeight`     | hachure line width; `0` derives it from the stroke width                                                                                                                                                                | `0`                       |
| `hachureGap`     | distance between hachure lines; `0` derives it from the stroke width                                                                                                                                                    | `0`                       |
| `hachureAngle`   | degrees                                                                                                                                                                                                                 | `-45`                     |
| `cornerRadius`   | number ≥ 0 (rectangles and types that declare it): the largest radius; a corner takes at most a quarter of the shorter side (diamonds: of the half side), like Excalidraw. "Round" edges use `ROUND_CORNER_RADIUS` (32) | `0`                       |
| `startArrowhead` | `none` \| `arrow` \| `triangle` \| `triangle-outline` \| `circle` \| `circle-outline` \| `diamond` \| `diamond-outline` \| `bar` \| namespaced id                                                                       | `none`                    |
| `endArrowhead`   | same as `startArrowhead`                                                                                                                                                                                                | `none`                    |
| `roughness`      | number; stored for future hand-drawn rendering, rendered clean in v1                                                                                                                                                    | `1`                       |
| `seed`           | integer; assigned at creation                                                                                                                                                                                           | `0`                       |
| `fontFamily`     | namespaced font id (`core.sans`, `core.hand`, `core.mono` or a registered host id)                                                                                                                                      | `core.sans`               |
| `fontSize`       | number 1–1000, world units                                                                                                                                                                                              | `20`                      |
| `fontWeight`     | 100–900 in steps of 100                                                                                                                                                                                                 | `400`                     |
| `fontStyle`      | `normal` \| `italic`                                                                                                                                                                                                    | `normal`                  |
| `textColor`      | CSS color string                                                                                                                                                                                                        | `#1e1e1e`                 |
| `textAlign`      | `left` \| `center` \| `right`                                                                                                                                                                                           | `left` (labels: `center`) |
| `verticalAlign`  | `top` \| `middle` \| `bottom`                                                                                                                                                                                           | `top` (labels: `middle`)  |
| `lineHeight`     | multiple of the font size, 0.5–5                                                                                                                                                                                        | `1.25`                    |

## Supported keys

Element definitions declare `style: { keys, defaults? }`. Types that do not declare it honor the M2 keys (`strokeColor`, `strokeWidth`, `strokeStyle`, `fillColor`, `fillStyle`). `editor.styles.supportedKeys(type)` returns the list. Built-in declarations: rectangle and diamond (shape keys incl. `cornerRadius`; round edges, `cornerRadius: 32`, by default like Excalidraw), ellipse (shape keys), line (stroke, fill and arrowhead keys; fills render only when `closed`; round caps/joins by default), arrow (stroke and arrowhead keys; round caps/joins and `endArrowhead: 'arrow'` by default), freedraw (`strokeColor`, `strokeWidth`, `roughness`, `seed`). Since M7, rectangle, diamond, ellipse, line and arrow also declare the eight text keys (for labels, with `textAlign: 'center'` and `verticalAlign: 'middle'` as type defaults), and `core.text` declares only the text keys. Records created before M7 have no text keys and fall back to the defaults chain.

## Defaults chain

Resolved per key, later entries winning: built-in → type declaration defaults → global (`styles.setDefaults(partial)`) → type (`setDefaults(partial, { type })`) → tool (`{ tool }`, stored in `tools.setDefaults`) → per-call `style`. The resolved style is **materialized** into new records for every supported key; later default changes never restyle existing elements. Renderers still resolve missing keys from the built-in defaults for older or partial records.

## Editing

- `styles.get(ids)` summarizes every key as `uniform`, `mixed` or `unsupported` with the number of supporting elements.
- `styles.apply(ids, patch, { mergeKey? })` writes one transaction (one history entry; `mergeKey` merges slider drags). `null` resets a known key to the defaults chain or deletes an extension key. Elements are skipped with a reason: `unsupported`, `permission`, `locked` or `missing`.
- `styles.copy(id)` / `styles.paste(ids, clipboard?)` copy the style and opacity, applying only the keys each target supports.

## Rendering (canvas)

Dash patterns scale with the stroke width; dotted strokes use round caps. `hachure` and `cross-hatch` fills clip parallel lines to the shape in local space and are cached per shape. `defineFillPattern(id, { draw })` and `defineArrowhead(id, { draw, inset })` register namespaced extensions via `mountCanvas({ fillPatterns, arrowheads })`; unknown ids are reported once (`render:paint`) and fall back to solid fills / no arrowhead.
