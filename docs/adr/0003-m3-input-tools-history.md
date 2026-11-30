# ADR 0003: M3 input, tools, selection and history

- Status: accepted
- Date: 2026-11-29
- Milestone: M3 ([architecture](../architecture.md))

## Context

M3 turns the headless engine into an editor. Every pointer and keyboard interaction must remain reproducible through public APIs, work without the browser view, and leave room for text editing (M7), collaboration previews (M5) and permissions (M4).

## Decisions

1. Tools, the input router, keymap, commands, the transform engine, interaction previews and history live in DOM-free `@drawback/core`. `@drawback/canvas` only translates DOM events into `editor.input.dispatch()` calls, applies `preventDefault`, pointer capture and the cursor, and draws the selection chrome.
2. The router's priority is fixed and documented: reserved text-editing stage, HTML views (never dispatched), navigation overrides (middle button, Space+drag, wheel, pinch, two-finger touch), selection and custom element handles, custom element interactions, the active tool, then pan fallback when a tool passes. A pointer sequence stays with the stage that consumed `pointerdown`.
3. Drag threshold and double-click detection happen in core so headless consumers behave exactly like the browser view.
4. Gestures write to an in-memory preview map (`editor.interactions`). Previews never enter change sets, snapshots or history and do not update the spatial index; hit testing during a gesture uses committed geometry. A finished gesture commits once with origin `local-user`.
5. History is local-only with field-level rebase (D7). `local-user`, `local-api` and `plugin` origins record by default; `remote`, `load`, `migration` and `history` do not. Undo and redo are ordinary change sets with origin `history`, so they synchronize. Selection is restored as local state only.
6. Capabilities and locks are enforced inside `editor.transform.*` and commands, not only in tools or UI. Element definitions declare capabilities; M4 combines them with permissions.
7. Selection chrome is a public model (`selection.outline/outlines/handles`, `interactions.marquee`) drawn by a replaceable `selectionRenderer`; `selectionRenderer: null` disables built-in chrome for hosts that draw their own.
8. Commands are the named, discoverable layer used by shortcuts and UI. Keyboard shortcuts match the produced key first and fall back to the physical key (`event.code`) for non-Latin layouts and shifted digits. `Mod` resolves per editor `platform`.
9. Multi-element resize is proportional; free resize applies to single elements whose capability is `free`.
10. Custom element definitions gained `capabilities`, `handles`, `interactions` and `geometry.filled`, all using method syntax so typed definitions stay assignable to the registry.

## Consequences

Hosts can drive every editor feature programmatically and replace tools, shortcuts, chrome or the whole input adapter. Custom tools and element handles use the same lifecycle as built-ins. Text editing, connectors, freehand and remote previews slot into reserved router stages and the existing preview channel.

The editor platform must be supplied at creation (`createEditor({ platform: detectPlatform() })`) because the core never inspects the browser. Rendering ~10k visible elements still costs ~100 ms per frame on the development machine; it is a rendering follow-up from M2, not an M3 regression.
