# ADR 0011: M11 React bindings and default UI

- Status: accepted
- Date: 2026-11-29
- Milestone: M11 ([architecture](../architecture.md))

## Context

Every editing feature was reachable through the public API, but the only UI was the vanilla playground test bench. React hosts (Fumble) had no idiomatic way to mount the canvas, subscribe to state or render React components as element views, and nobody could use the library as an editor without building all controls.

## Decisions

1. **Two packages.** `@drawback/react` holds the bindings; `@drawback/ui` holds the default editor and depends on the bindings. Both use only public exports of `core` and `canvas` (enforced by the boundary check).
2. **React 19 only**, as a peer dependency.
3. **State through `events.onAny` and selectors.** Core gained `events.onAny`; `useEditorValue(selector, { events, equals })` builds on `useSyncExternalStore`, recomputes after events and re-renders only when the selected value changes (`shallowEqual` by default). Hooks pass narrow event lists, so pointer moves and pans do not re-render controls.
4. **React HTML element views render as portals** of the provider tree (`defineReactRenderer`, `reactHtmlView`). The canvas root of an `<EditorView>` is registered with the provider's portal registry; views resolve it on mount. Outside an `<EditorView>` each view gets its own root.
5. **Plain CSS with tokens.** One stylesheet whose rules sit in `@layer drawback` under `.db-editor`, colored and sized by `--db-*` properties, themed with `data-theme`. Narrow layouts use a container query on the editor, applied only to the default layout overlay, so stock components placed in host sidebars keep their desktop look.
6. **The UI owns no page layout.** `<DefaultEditor>` fills its container with floating islands; menus and dialogs portal into the editor root. Components also work alone inside an `EditorProvider` + `UiProvider`.
7. **Customization by registries and props.** `createUiRegistry()` holds toolbar items, context menu items, property editors and icon overrides per editor; `components` replaces stock components, `hidden` removes controls, `slots` inject host content. Element definitions describe themselves (`describe` → label and icon id).
8. **Icons from `lucide-react` (ISC)**, wrapped in an icon-id registry. _Superseded:_ the package no longer depends on `lucide-react`. Lucide's outlines are vendored as data (`packages/ui/src/components/lucide-icons.ts`, notices in `THIRD_PARTY_NOTICES.md`), drawback's own style icons are drawn on the same 24-unit grid in the same style, and one renderer draws them all; the registry still accepts Lucide components.
9. **Shared canvas background** is a document setting (`settings.background`, `core.manage-canvas`); views add `defaultBackground` for themes and can force their own `background`.
10. **Minimap in the canvas package** (`mountMinimap`) with a renderer `minimap` hook; its element layer is cached and only the viewport rectangle redraws while panning inside the current extent.

## Consequences

The default editor and a host-built UI share the same hooks and components. With the default UI mounted, panning stays at the bare canvas frame time and causes no DOM mutations, selection changes render within a frame, and the layers panel scrolls 50,000 rows by rendering about 26.

Limitations: dark theme does not invert element colors; only English strings ship; keyboard shortcuts act while focus is on the canvas; a forced transparent background needs a view mounted transparent; there is no non-React default UI.
