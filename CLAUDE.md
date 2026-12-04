# drawback: notes for agents

## Deliberate UI decisions (keep them)

- **Toolbar shortcut hints stay visible.** Each tool button shows its shortcut key (H, V, R, D, O, …) in the bottom-right corner (`.db-tool-key`, rendered by `ToolButton` in `packages/ui/src/features/toolbar/toolbar.tsx`, `showShortcut` defaults to `true`). This differs from Excalidraw, whose toolbar shows no hints. Keep them anyway, even when aligning other UI with Excalidraw: the project owner prefers them. They are only hidden in the compact (mobile) layout and in zen mode, which is intended. Hosts can still pass `showShortcut={false}` per button.

## Project structure

The React code (`packages/ui`, `packages/react`, `apps/web`) follows the bulletproof-react layout: shared code in `components/`, `hooks/`, `lib/`, `stores/`, `types/` and `utils/`; features in `features/<name>/`; composition in `app/`. Imports only flow shared → features → app, and features never import each other. `bun run structure` enforces it (part of `bun run check`). `packages/core` and `packages/canvas` are framework-free and organized by domain folders.

## Core conventions

- Controllers get an `EditingHost<HostEditor>` where `HostEditor` is an `EditorSlice<…>` of exactly the editor API they use; widen the slice when you need more, and keep the full editor only for modules that hand it to public extension points (ADR 0015).
- Local commit adjustments are `CommitDerivation` steps registered in order in `EditorInstance` (`tx/derivation.ts`), not new code in the commit path.
- Use `#private` members in core classes.
- Controllers that hand the editor to public extension points (tool contexts, element hooks, resolvers, paste hooks, link handlers, snap strategies) do so through `host.extensionEditor`; their own calls go through their `EditorSlice`.
- Internal reactions to document changes and loads are ordered steps in `DocumentSteps` (`tx/document-steps.ts`), not new `eventHub.on('document.change')` handlers.
- Element records, element styles and style chains are immutable: geometry, bounds and resolved styles are cached by object identity (`WeakMap`). Never mutate a record, its `style`, or a value returned by `resolveStyle`, `inRenderOrder` or `query`.

## React invariants

- `useEffectEvent` functions must never run during render. Callbacks that may (command `canRun`, selectors) read the latest props through `useLatest` (`packages/ui/src/hooks/use-latest.ts`) instead.
- `#private` fields assigned in a constructor are not visible to field initializers (they run first). Initialize such fields in the constructor body.
- `useEditorValue` without `events` re-runs on every editor event, including pointer moves: always pass the events a selector depends on.
