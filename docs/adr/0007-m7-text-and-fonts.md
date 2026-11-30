# ADR 0007: M7 text, labels and fonts

- Status: accepted
- Date: 2026-11-29
- Milestone: M7 ([architecture](../architecture.md))

## Context

The engine had no text. Every record carried an untyped `label` field nobody read, M5 deferred text previews and M6 deferred labels. Boards need standalone text, text inside shapes and on connectors, inline editing that works with input method editors and every keyboard layout, and fonts the host controls. Text must sync like any other edit and must not make sync results depend on the fonts installed on each machine.

## Decisions

1. **Editing uses a native `<textarea>` placed over the canvas** in the HTML layer. The browser handles IME composition, keyboard layouts, clipboard, spellcheck and undo while typing. `contenteditable` (needed only for rich text) and a custom canvas editor were rejected. The canvas hides the edited text while the textarea shows it.
2. **Labels are properties of their element** (`label: { text, position?, offset? }`), not separately bound text elements. A type opts in with the `label` definition hook (`textBox` returns a local box or `'path'`, `fitHeight` enables growth). Labels are validated only for types with the hook, so existing documents and other types are unchanged.
3. **The record size is the source of truth.** The editing client measures text and writes `w`/`h`. Receivers and headless editors never re-measure on apply. Core ships a deterministic approximate measurer for headless creation; `mountCanvas` installs a Canvas 2D measurer.
4. **Sizing and growth are derived ops.** For local origins, the commit pipeline refits auto-size text (keeping the left, center or right edge for the alignment), switches text to fixed width after a side resize, scales the font after a corner resize, and grows labelled shapes (top edge fixed, never shrinking). These ops land in the same change set before connector follow, so bound arrows follow the growth. Previews apply the same normalization. Derived sizes count as part of the content edit, and `trust: 'checked'` receivers accept `x`/`w`/`h` values that equal their own recomputation.
5. **Text styling is part of the style model.** `fontFamily` (a font id), `fontSize`, `fontWeight`, `fontStyle`, `textColor`, `textAlign`, `verticalAlign` and `lineHeight` are ordinary style keys: materialized at creation, edited with `styles.apply`, mixed-value aware. Shapes and connectors default to centered labels.
6. **Fonts are registered, not bundled into the engine.** `editor.fonts` holds descriptors (id, CSS family, sources, fallbacks, optional metrics) and load status; documents store only font ids. The canvas package supplies the `FontFace` loader. Font loads re-layout and repaint but never write to the document; `text.refit()` is the explicit way to resize boxes after a font change.
7. **Default fonts live in the optional `@drawback/fonts` package:** Inter as `core.sans` and Caveat as `core.hand`, both OFL-1.1, latin and latin-ext subsets. Excalifont was the first choice for `core.hand`; its license could not be verified from any published source, so the plan's fallback (Caveat) was used.
8. **Plain text only.** One style per element; concurrent edits to the same text are last-writer-wins per leaf (`props.text`, `label.text`). Rich text stays in the v1.x backlog.

## Consequences

Text sync, history and permissions reuse the existing machinery: a typing session is one gesture, one preview stream (composition is never streamed) and one undo entry. Line breaks can differ between clients only when their fonts differ; boxes never do. The layout engine relies on `Intl.Segmenter` for word and grapheme breaks and on the browser for bidi and shaping, so it does not implement the full Unicode line-breaking algorithm; the textarea/canvas parity corpus in the browser tests guards the cases that matter.
