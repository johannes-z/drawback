# Links

An element's `link` field holds a URL string. Links are ordinary document data: setting or clearing one is a transaction (undoable, synced, checked against `core.edit.content`).

```ts
editor.links.set(id, 'https://example.com');
editor.links.get(id); // 'https://example.com'
editor.links.set(id, undefined); // removes the field
```

## Schemes

| Scheme                                   | Default                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `http`, `https`, `mailto`                | Allowed; opened with `window.open(url, '_blank', 'noopener,noreferrer')` |
| `javascript`, `data`, `vbscript`, `file` | Never allowed, even through `setAllowedSchemes` or `registerScheme`      |
| Anything else, relative links            | Not allowed until a handler is registered                                |

```ts
const off = editor.links.registerScheme('fumble', {
  open: (url, { elementId, source }) => openInApp(url),
  canOpen: (url) => parseAppLink(url) !== null, // false keeps the link inert
});
editor.links.registerScheme('', { open: navigateRelative }); // scheme-less links
editor.links.setAllowedSchemes(['https']); // replaces the allowlist
```

- The scheme is read case-insensitively after trimming and removing control characters, so `" JavaScript:..."` is still blocked.
- Links are limited to 2,048 characters. `links.set` rejects disallowed or too long URLs with `ValidationError`; records loaded or received from peers keep whatever they hold, but never open unless allowed.
- Registering a handler for `http`/`https` replaces the browser opener (e.g. to route same-origin links inside the app).

## Opening

`links.open(elementId | { url }, { source })` opens through the scheme's handler and returns `false` when the URL is not allowed, has no handler or its handler's `canOpen` refuses. Before calling the handler it emits `link.open` with `{ url, scheme, elementId?, source }`.

In the canvas view:

- **Mod+click** (Ctrl, or Cmd on macOS) with the selection tool opens the topmost linked element under the pointer, including locked elements and elements the user may not select.
- A **link icon** (external-link glyph) is drawn above the top-right corner of every visible element whose link can open; hovering it shows the URL in a tooltip and clicking it opens the link. `mountCanvas(…, { linkBadges: false })` turns icons off; `linkBadges: 'unselected'` leaves the single selected element without one (the default UI shows its link editor there instead). Icons hide during interactions.

## Element links

A link can point at another element of the same document, like Excalidraw's "Copy link to object":

```ts
const url = editor.links.elementUrl(id); // 'https://app.test/board?element=<id>' (current page)
editor.links.set(other, url); // any element can link to it
editor.links.elementOf(url); // <id> while it exists and is viewable
editor.links.open(other); // centers the view on <id> (selection unchanged); no new tab
```

- The default format (`pageElementLinks`) is the current page URL with an `element` query parameter; other parameters and the hash are kept. A URL counts as an element link when its origin and path match the current page. Without a page URL (headless), `elementUrl` returns `undefined`.
- `links.setElementLinks({ toUrl, parse })` replaces the format, e.g. to include a scene id or use an app scheme; `setElementLinks(undefined)` restores the default. Element links may use a scheme that is not on the allowlist, but never a blocked one.
- A link to an element that no longer exists (or that the viewer cannot see) falls back to the normal scheme handling.
- The default UI's element menu has "Copy link to object" (command `ui.copyElementLink`) next to "Edit link…".

## Per-viewer links

Servers that must hide some links from some users project records with a transform:

```ts
editor.sync.project(changeSet, actor, {
  transform: (record) =>
    record.kind === 'element' && record.link && !canSee(actor, record.link)
      ? omitLink(record)
      : record,
});
```

See the [VTT integration guide](../guides/vtt-integration.md).
