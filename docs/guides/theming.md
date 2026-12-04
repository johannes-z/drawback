# Theming

`@drawback/ui/styles.css` puts every rule in `@layer drawback` under the `.db-editor` root, so unlayered host styles win and nothing applies outside the editor.

```tsx
<DefaultEditor editor={editor} theme="dark" />               // 'light' | 'dark' | 'system'
<DefaultEditor editor={editor} theme={theme} onThemeChange={setTheme} />  // controlled
```

`system` follows `prefers-color-scheme`. The resolved theme is set as `data-theme` on `.db-editor`.

## Tokens

Override custom properties on `.db-editor` or on a wrapper:

```css
.my-board .db-editor {
  --db-color-primary: #d9480f;
  --db-radius: 4px;
  --db-font-ui: 'Inter', sans-serif;
}

.my-board .db-editor[data-theme='dark'] {
  --db-color-surface: #1b1b1f;
}
```

| Token                                                                                              | Use                                                              |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `--db-color-surface`, `-surface-muted`, `-surface-hover`                                           | Islands, controls, hover                                         |
| `--db-color-text`, `--db-color-text-muted`                                                         | Text                                                             |
| `--db-color-primary`, `-primary-soft`, `--db-color-on-primary`                                     | Active tools, selection, buttons                                 |
| `--db-color-primary-hover`, `-primary-soft-hover`                                                  | Hover on active controls                                         |
| `--db-color-border`, `--db-color-danger`, `--db-color-focus`                                       | Borders, destructive items, focus                                |
| `--db-color-bar`, `-bar-hover`, `-bar-active`, `-bar-active-hover`                                 | Menu, layers, zoom, history and help bars (flat, no shadow)      |
| `--db-color-minimap-background`, `-minimap-element`, `-minimap-viewport`, `-minimap-viewport-fill` | Minimap canvas (resolved to plain colors when the theme changes) |
| `--db-color-backdrop`, `--db-shadow-island`                                                        | Dialog backdrop, island shadow                                   |
| `--db-radius`, `--db-radius-small`                                                                 | Corners                                                          |
| `--db-font-ui`, `--db-font-size`, `--db-space-1…4`                                                 | Typography and spacing                                           |
| `--db-button-size`, `--db-panel-width`                                                             | Control and panel sizes                                          |

## Canvas background

The canvas uses, in order: a forced view `background`, the document's shared background (`editor.document.setBackground(color)`, needs `core.manage-canvas`), then the view's `defaultBackground`. Dark mode works like Excalidraw's: the view sets `theme: 'dark'` and the scene canvases are shown through `invert(93%) hue-rotate(180deg)`, so the white default background reads as `#121212`, black strokes read as light and documents keep their real colors. Images are drawn with `renderContext.imageFilter`, which cancels the filter; custom renderers apply it to anything that must keep its colors. Exports are never filtered.

## Narrow containers

Below 640 px of editor width (a container query, not the window), the default layout moves the toolbar to the bottom, turns panels into bottom sheets, hides the minimap and enlarges buttons to 40 px.
