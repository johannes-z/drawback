# Document format v1

The core serializes a `DocumentSnapshot` object with format identifier `drawback/document` and `formatVersion: 1`. `document.serialize()` returns this object; it does not persist it or produce a file.

## Records

The snapshot contains normalized `element`, `layer`, `group`, and `asset` records. Records are plain JSON data: functions, DOM objects, class instances, accessors, symbols, cycles, non-finite numbers, unsafe property names, and sparse or decorated arrays are rejected. IDs are opaque strings branded by record kind in TypeScript. IDs must be unique within their kind; element order is a fractional-index key within its layer.

Records are immutable after being accepted. Updates replace a record, so consumers may use identity comparisons. Snapshot output uses deterministic record ordering; semantic z-order comes from layer/order fields, not array position.

The first empty editor contains a default layer named `Layer 1`. A document may temporarily contain no layers (for example after an authoritative remote delete); creating an element without a `layerId` then creates a new default layer in the same transaction. Elements require an existing layer. Element `props` are validated against a registered type's synchronous Standard Schema validator. Registered types may migrate one version at a time; missing migrations or invalid known records reject the load atomically.

## Unknown element types

An unregistered or newer-version element retains its original JSON record, including extension fields. It is returned by `elements.unknown()`, can be queried and moved using base fields, and cannot have its custom `props` edited. Registering a compatible definition validates/migrates it and emits a normal migration-origin change when record data changes. Invalid data remains unknown and is reported through `events.onError`.

## Snapshot validation

- Snapshot format versions other than 1 are rejected; they are never silently coerced.
- Unknown top-level snapshot properties are rejected. Application metadata belongs in `meta` or namespaced record `data`.
- Snapshots are limited to 100,000 records. JSON traversal is limited to 64 levels, 10,000,000 values (about 100 per record at the record limit), and 10,000,000 characters per string.
- Layer/group parent references must exist and be acyclic. Element layer/group references must exist.
- `permissions` on elements, layers and groups must be `{ allow?: string[]; deny?: string[] }` with namespaced capability strings (≤ 256 entries each); see the [permissions spec](./permissions.md).
- Empty groups are removed by the editor in the same local transaction that removes their last member.
- Pending assets cannot have a source URL. Asset `src` must be durable: `blob:`, `data:`, `file:`, `javascript:` and `vbscript:` URLs are rejected. Image assets with a `mime` must use an image type; `width`/`height` are at most 65,535 and `bytes` at most 2^40.

## M6 element types and style

- `core.line` — `props: { points: [x, y][], curved = false, closed = false }`. Points are element-local, 2–4096 entries, coordinates within ±1e7. Closed lines may be filled.
- `core.arrow` — `props: { points, curved = false, start: { binding }, end: { binding } }`. `binding` is `null` or `{ elementId, mode: 'element', gap }`, `{ elementId, mode: 'boundary', focus: { x, y } (0–1), gap }` or `{ elementId, mode: 'anchor', anchor, gap }` with `0 ≤ gap ≤ 1000`. Bindings are stored only on the connector; target records never reference connectors. A binding to a missing element is kept and reported by `bindings.stale()`.
- `core.freedraw` — `props: { points: [x, y, pressure, …] (flat), simulatePressure = true, variability?: 'constant' | 'variable', options?: { thinning, smoothing, streamline, taperStart, taperEnd } }`. `constant` strokes keep one width (1.4× the stroke width, like Excalidraw's fixed-width pen) and ignore pressure and `thinning`; a missing `variability` means `variable`. The freedraw tool draws `constant` strokes unless its tool defaults set `variability`; like Excalidraw, the first pen stroke sets that default to `variable` when none is set. A stroke whose ends are within 8 units of each other (at least 3 points) is closed: like Excalidraw, its simplified centerline is filled with `fillColor` in `fillStyle`.
- `style` follows the [style spec](./style.md): known keys are validated strictly, extension keys must be namespaced, and new records receive every key their type supports (materialized defaults, including a random `seed`).

## M7 text and labels

- `core.text` — `props: { text: string, sizing: 'auto' | 'fixed' = 'auto' }`. Text is at most 100,000 UTF-16 units; `\r\n`/`\r` become `\n` and control characters other than `\n`/`\t` are removed. `w`/`h` are written by the editing client and are authoritative (auto boxes fit the text, fixed boxes wrap at `w`).
- `label` — for types that declare the `label` hook (built-in rectangle, diamond, ellipse, line, arrow): `{ text: string, position?: 0–1, offset?: number }` plus namespaced extension keys. Other types keep `label` as arbitrary JSON.
- Text style keys (`fontFamily`, `fontSize`, `fontWeight`, `fontStyle`, `textColor`, `textAlign`, `verticalAlign`, `lineHeight`) follow the [style spec](./style.md). Font descriptors and URLs are never stored in documents; `fontFamily` holds only an id.

## M8 images

- `core.image` — `props: { assetId, naturalWidth, naturalHeight, crop?: { x, y, width, height } (source pixels), mask?: 'rect' | 'ellipse' | 'diamond' | namespaced id }`. The element box is the visible frame; the crop selects the source region; the mask shape is the element geometry. Style keys: `cornerRadius`, `strokeColor`, `strokeWidth`, `strokeStyle`.
- Element definitions may declare `assets(element)` to list referenced asset ids.
- `document.serialize()` throws `PendingAssetsError` while asset records are pending unless `{ pendingAssets: 'omit' | 'keep' }` is passed; `document.snapshot()` returns the in-memory state unchanged.

## M9 settings record

- `{ kind: 'settings', id: 'document', grid?, data? }` is an optional singleton; any other id is rejected. `data` keys must be namespaced.
- `grid`: `{ type: 'none' | 'square' | 'dot' | 'hex-pointy' | 'hex-flat', size (1–100,000), origin { x, y }, rotation (radians), visible, color, opacity (0–1), lineWidth (0.5–8 screen px), majorEvery? (2–100), majorColor?, placement? ('background' | 'overlay' | { aboveLayer: layer id }) }`; namespaced extension keys are allowed. Documents without a settings record have no grid.
- `background?` (M11): a CSS color shared by everyone viewing the document. Views use it unless they force their own background (`mountCanvas({ background })`); without it they use their `defaultBackground`.

The document format is separate from application persistence and transport formats. The host remains responsible for authorization and server-side filtering.
