# ADR 0016: Performance pass, plugins and decoupling

- Status: accepted
- Date: 2026-11-30

## Context

A review found quadratic and whole-document work on hot paths, and coupling that made features hard to reuse:

- `useCommand` re-evaluated on every event.
- Group membership was found by scanning the document.
- Geometry and bounds were recomputed every frame.
- There was no unit for packaging a feature across core, canvas and UI.

## Decisions

**Performance**

1. **Indexes instead of scans.**
   - Group membership is indexed (element → group, group → members and child groups) and updated from change sets.
   - The selection keeps a `Set`.
   - Moving elements between layers, duplicating, copying groups and checking ungroup no longer loop over the document per element.
2. **`useCommand` re-checks only after `COMMAND_EVENTS`.** These are document, selection, tool, mode, permission and history changes, plus a new `command.change` event for registrations and key bindings.
3. **Caching by identity.** Records, styles and style chains are immutable, so the scene caches geometry and bounds per record and `resolveStyle` caches per (defaults, style) pair, all in `WeakMap`s.
   - The scene memoizes whole-document results (`query`, `inRenderOrder`, `contentBounds`) per document version, permission and mode.
   - `intersecting` reuses cached bounds.
4. **Local commits stage the draft's normalized records directly** when nothing was committed since the draft captured them. Otherwise the draft is rebased as patches.
5. **Level of detail.** Elements below `detailThreshold` screen pixels (default 2) draw as a box.
6. **Layers panel.** Rows are built per layer on demand, and collapsed layers are skipped.
7. **The JSON value limit is 10 million.** 100,000 records with materialized styles need about 4.5 million values; the old 2 million limit rejected documents above roughly 44,000 elements.

**Structure and coupling**

8. **Document reactions are ordered steps** (`DocumentSteps`), like commit derivations.
9. **Splits.**
   - Record writing (`tx/record-writer.ts`) and change-set staging (`tx/stage.ts`) left `EditorInstance`.
   - The HTML band planner (`view/bands.ts`, unit-tested), HTML views (`view/html-layer.ts`) and link badges left `mountCanvas`.
   - The UI menus are now separate features: main menu, context menu, export, shortcuts and canvas commands.
10. **Extension hand-off.** Controllers that run extensions get the full editor only as `host.extensionEditor`, used solely where it is handed to extensions. Their own calls go through their `EditorSlice`. Public extension signatures are unchanged.
11. **Plugins.** `definePlugin` bundles element types, capabilities, fonts, tools, commands, key bindings, link schemes, commit and paste hooks, and a `setup` with cleanup.
    - `editor.plugins.install` installs everything or nothing, and uninstall reverses it. `createEditor({ plugins })` installs them at creation.
    - `@drawback/canvas` and `@drawback/ui` add `canvas` and `ui` facets through declaration merging. Views and the default UI install them from the editor's plugins.
12. **Shared helpers.**
    - `toError` is one exported helper (it was duplicated 16 times).
    - `@drawback/fonts/assets` exports every font file URL (it was copied into five hosts).
    - The site build resolves workspace packages through the `source` condition.
13. **Guards.** An SVG export test fails when a built-in renderer or style falls back to raster, catching drift in the SVG recording context.

## Consequences

Headless timings in a 10,000-element document with a 1,000-element group:

| Operation                      | Before     | After      |
| ------------------------------ | ---------- | ---------- |
| Ungroup check, 20 evaluations  | 299,505 ms | 21 ms      |
| Copy grouped selection         | 619 ms     | 80–90 ms   |
| `intersecting` ×20             | 1,301 ms   | 155–170 ms |
| `contentBounds` ×20            | 1,220 ms   | 4 ms       |
| `query` ×20                    | 195 ms     | 13 ms      |
| Duplicate 1k                   | 145 ms     | 81 ms      |
| `styles.apply` on 10k elements | 1,008 ms   | 603 ms     |

- Applying 1,000 remote updates in a 50,000-element document takes about 34 ms. Input validation, the spatial index and events remain; reaching 10 ms needs a separate trusted fast path for remote change sets.
- Values returned by `query`, `inRenderOrder` and `resolveStyle` are frozen and shared.
- `@drawback/react` and `@drawback/ui` require React 19.2.
