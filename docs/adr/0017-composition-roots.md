# ADR 0017: Composition roots for the editor, canvas view and layers panel

- Status: accepted
- Date: 2026-12-04

## Context

After ADR 0015, three units still mixed several responsibilities over shared private state: `EditorInstance`, `mountCanvas` and `LayersPanel`. The other large files are long but each covers one domain.

## Decisions

1. **`editor.ts` only creates and connects controllers.**
   - `editor-api.ts`: the public contract types, re-exported by `editor.ts` so import paths are unchanged (as in ADR 0015).
   - `model/type-registry.ts`: registered element types, unknown elements and capabilities.
   - `tx/document-store.ts`: the committed records and their change log. It is the only place that changes them.
   - `tx/transactions.ts`: decides what may be committed (drafts, permissions, derivations, commit hooks, remote changes).
   - `tx/document.ts` and `elements/elements.ts`: plain functions that build `editor.document`, `editor.sync` and `editor.elements`. They hold no state, so they are not classes.
2. **`view.ts` only mounts the DOM, schedules frames and subscribes to events.** In `view/`, `scene-painter.ts` owns the scene canvases and the retained frame, `element-drawer.ts` draws single elements, `overlay-painter.ts` and `link-badges.ts` draw above the scene, and `plugin-renderers.ts` follows plugins.
3. **The layers panel** keeps selection, keyboard and expansion state. Rows (`layer-row.tsx`), dragging (`use-row-drag.ts`) and row operations (`row-actions.ts`) are separate.

## Consequences

- `editor.ts` shrank from 2,462 to about 650 lines, `view.ts` from 1,558 to about 710 and `layers.tsx` from 949 to 430.
- The public API, API reports and behavior are unchanged.
