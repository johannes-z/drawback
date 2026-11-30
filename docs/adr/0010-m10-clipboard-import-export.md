# ADR 0010: M10 clipboard, import and export

- Status: accepted
- Date: 2026-11-29
- Milestone: M10 ([architecture](../architecture.md))

## Context

The engine could serialize and load its own snapshots and duplicate elements, but hosts had no way to copy content between editors, use the system clipboard, exchange files that keep document data apart from preferences, ship images offline, or produce PNG and SVG. Fumble intercepts paste and drop in the capture phase and stores base64 images in its scene. It needs clipboard hooks and exports that keep URLs.

## Decisions

1. **The clipboard payload is its own versioned format** (`interactive-canvas-clipboard` v1). It carries element records in render order, the groups whose members are all copied, the asset records they reference (never bytes), layer hints, the source document and editor instance, and the bounds. It is not a document ([spec](../spec/clipboard-format.md)).
2. **Paste regenerates every id and remaps every reference.** Group ids, `groupId`, group `parentId`, connector binding targets and element `refs` are remapped. Bindings to elements outside the payload are cleared and their ends keep their positions. Element definitions can sanitize copies and adjust pastes with `clipboard: { copy, paste }`. Hosts can transform or veto pastes with `clipboard.onBeforePaste`.
3. **Assets are reused, not duplicated.** The same id with the same `src` is reused, then any asset with the same `src`, and only then is a new record created (keeping the source id when it is free).
4. **Paste is an ordinary local transaction.** One undo entry. `core.create` on the target layer, `core.group` and `core.edit.assets` are enforced at commit, so a denied paste leaves the document unchanged. Cut is copy plus `transform.delete`; elements that may not be deleted stay and are reported.
5. **Native clipboard events for the keyboard, the async API for commands.** The canvas handles `copy`, `cut` and `paste` (on the root, and on the document while focus is inside the root, because Firefox targets the body). It writes `text/plain` (payload JSON) and `text/html` (a base64 `data-` attribute plus a readable list). The `core.copy`, `core.cut` and `core.paste` commands go through a core `SystemClipboardBridge` that the canvas implements with `navigator.clipboard`. When that is denied, they fall back to a module-level buffer shared by editors on the page and emit `clipboard.fallback`.
6. **One file wrapper, separate blocks.** `interactive-canvas-file` v1 holds `document` (records, asset references, the settings record), and optional `preferences`, `view` and namespaced `meta`. Transient state is never written. Replace-import is one atomic `document.load` and needs `core.manage-layers`. Merge-import goes through the clipboard insertion path, adds layers with new ids and ignores the file's grid unless asked. File versions migrate step by step through `io.registerDocumentMigration`; newer versions are rejected ([spec](../spec/file-format.md)).
7. **Bundles are a separate format.** `interactive-canvas-bundle` v1 wraps a normal file and adds base64 asset bytes. Documents stay URL-only. Importing a bundle turns embedded assets into pending assets with attached local files, so the host uploader makes them durable (M8 flow).
8. **Export shares one draw path with the view.** `drawElement` was extracted from the view. PNG export draws on an `OffscreenCanvas` through it, with a temporary image cache fed by a new `assets.source(id)` accessor.
9. **SVG is recorded, not re-implemented.** `SvgRecordingContext` implements the subset of `CanvasRenderingContext2D` the built-in renderers use. It flattens transforms into path data, turns clips into `<clipPath>`, text into `<text>` and image draws into a cropped nested `<svg>`. During export `Path2D` is temporarily replaced with a recording path, and shapes and props are cloned so per-shape caches never hand native paths to the recorder. Custom renderers provide `exportSvg(element, context)`; without it, or when recording hits an unsupported operation (gradients, patterns, `getImageData`), the element is rasterized into an embedded PNG and reported as `svg-raster-fallback`.
10. **No Excalidraw compatibility.** The library has its own formats. Hosts that need `.excalidraw` import write a parser against `io.importDocument` and `clipboard.paste`.

## Consequences

Content moves between editors, tabs and documents without id collisions or duplicated assets, and every paste or import obeys permissions and undoes as one step. Exported PNG and SVG match the live view for built-in elements; tests compare the SVG rendered through `<img>` with the PNG.

Limitations: SVG references fonts by family and does not embed them. Images that taint a canvas are left out of PNG export (`tainted-image`). HTML views export through their canvas `draw`. Pending assets pasted into another editor stay placeholders. Raster fallbacks draw without images.

Replace-import validates records once, inside `document.load`, so importing a 50k-record file costs about as much as loading it.
