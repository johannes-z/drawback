# Text and labels

M7 adds a `core.text` element, labels on shapes and connectors, and inline editing.

## Text elements

```ts
const id = editor.text.create({ text: 'Hello', x: 100, y: 80 }); // auto-size
editor.text.create({ text: 'Wraps at 200 units', x: 100, y: 140, width: 200 }); // fixed width
```

- `props: { text, sizing: 'auto' | 'fixed' }`. Auto boxes fit the unwrapped text; fixed boxes wrap at `w` and grow `h`.
- Text is stored as typed: line endings become `\n`, control characters other than `\n` and `\t` are removed, and Unicode normalization is not applied. At most 100,000 characters.
- Resizing from a side handle switches to `fixed`; resizing from a corner scales `fontSize`.
- Styles: `fontFamily`, `fontSize`, `fontWeight`, `fontStyle`, `textColor`, `textAlign`, `verticalAlign`, `lineHeight` (see the [style spec](../spec/style.md)). `styles.apply(ids, { fontSize: 32 })` refits every auto-size text in the same transaction.

## Labels

Rectangles, ellipses, diamonds, lines and arrows accept `label: { text }`:

```ts
editor.elements.update(boxId, { label: { text: 'Start' } });
editor.elements.update(arrowId, { label: { text: 'yes', position: 0.25, offset: 0 } });
```

- Shape labels wrap inside the shape's text box. When a local edit makes the label taller than the box, the shape grows (top edge fixed) in the same change set, and bound arrows follow. Shapes never shrink automatically.
- Connector labels sit at `position` (0–1 along the path) plus a perpendicular `offset`, stay horizontal, interrupt the line, and count toward bounds and hit testing.
- Labels use the element's text style keys; shapes and connectors default to centered text.

### Labels on custom elements

```ts
defineElement({
  type: 'example.token',
  // …
  style: { keys: [...TEXT_STYLE_KEYS], defaults: LABEL_STYLE_DEFAULTS },
  label: {
    textBox: (token) => ({ minX: -40, minY: token.h + 4, maxX: token.w + 40, maxY: token.h + 40 }),
  },
});
```

`textBox` returns a local box or `'path'` (connectors). Add `fitHeight(element, labelHeight)` to let the element grow; omit it to let text overflow. `boxLabelHooks(widthRatio, heightRatio)` builds hooks for box-like shapes.

## Editing

- **Pointer:** the text tool (`T` / `8`) creates auto text on click and fixed text on drag; clicking existing text edits it. With the selection tool, double-click edits text and labels (inside an unfilled shape too) and creates text on empty canvas (`text.configure({ doubleClickCreatesText: false })` turns that off). Double-click an arrow to edit its label; `Mod`+double-click edits its points. Lines keep double-click for point editing unless the label itself is hit.
- **Keyboard:** `Enter` edits the selected text or label (lines and arrows enter point editing). In the textarea, `Escape`, `Mod+Enter`, a click outside or `Tab` commit; `Enter` inserts a newline. Editor shortcuts never fire while the textarea has focus.
- **API:**

```ts
const session = editor.text.startEditing(id, { target: 'label', selection: 'all' });
editor.text.update('new value', { selectionStart: 9, selectionEnd: 9, composing: false });
editor.text.stopEditing({ commit: true });
editor.text.startCreating({ x, y, sizing: 'auto' });
```

A session is one interaction gesture: frame-throttled previews stream to peers (`interaction.preview`, kind `text`), IME composition pauses them, and the commit is one undo entry carrying the session id as `previewId`. Committing empty text deletes a standalone text element (or creates nothing for a new one) and removes a label. Starting another gesture commits the open session; `interactions.cancel()` and `stopEditing({ commit: false })` discard it. A remote delete ends the session with `reason: 'deleted'`. Editing requires `core.edit.content` and is blocked in view mode.

Events: `text.editing { state: 'start' | 'change' | 'end', elementId, target, reason? }`.

## Layout and measurement

`layoutText(text, { font, lineHeight, maxWidth?, align?, alignWidth? }, measurer)` is DOM-free. It breaks lines at `\n`, wraps at `Intl.Segmenter` word boundaries (punctuation stays with its word, CJK breaks between characters), splits over-long words between graphemes, expands tabs to four spaces and detects the paragraph direction. Bidi and shaping are left to the browser because each line is drawn as one string.

`editor.text.layout(id)` / `layoutOf(record)` return the element's `ElementTextLayout` (lines, font, CSS font string, color, local box). Custom renderers receive it as `renderContext.text`, plus `renderContext.editingText` while the local user edits that element. `drawTextLayout(ctx, layout)` from `@drawback/canvas` draws it.

The record size is authoritative: receivers render the stored `w`/`h` and only wrap within it with their own measurer. Headless editors use a deterministic approximate measurer; inject an exact one with `editor.text.setMeasurer()`.

## IME and international text

The textarea handles composition natively; previews and commits wait for `compositionend`. Browser tests cover Japanese composition (Chromium CDP) and round trips for German, Arabic, Hebrew, emoji ZWJ sequences, Devanagari, Thai and CJK. Safari and Firefox IME behavior is checked manually.
