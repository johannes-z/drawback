# Theming

`@drawback/ui/styles.css` puts every rule in `@layer drawback` under the `.nx-editor` root, so unlayered host styles win and nothing applies outside the editor.

```tsx
<DefaultEditor editor={editor} theme="dark" />               // 'light' | 'dark' | 'system'
<DefaultEditor editor={editor} theme={theme} onThemeChange={setTheme} />  // controlled
```

`system` follows `prefers-color-scheme`. The resolved theme is set as `data-theme` on `.nx-editor`.

## Tokens

Override custom properties on `.nx-editor` or on a wrapper:

```css
.my-board .nx-editor {
  --nx-color-primary: #d9480f;
  --nx-radius: 4px;
  --nx-font-ui: 'Inter', sans-serif;
}

.my-board .nx-editor[data-theme='dark'] {
  --nx-color-surface: #1b1b1f;
}
```

| Token                                                          | Use                               |
| -------------------------------------------------------------- | --------------------------------- |
| `--nx-color-surface`, `-surface-muted`, `-surface-hover`       | Islands, controls, hover          |
| `--nx-color-text`, `--nx-color-text-muted`                     | Text                              |
| `--nx-color-primary`, `-primary-soft`, `--nx-color-on-primary` | Active tools, selection, buttons  |
| `--nx-color-primary-hover`, `-primary-soft-hover`              | Hover on active controls          |
| `--nx-color-border`, `--nx-color-danger`, `--nx-color-focus`   | Borders, destructive items, focus |
| `--nx-color-backdrop`, `--nx-shadow-island`                    | Dialog backdrop, island shadow    |
| `--nx-radius`, `--nx-radius-small`                             | Corners                           |
| `--nx-font-ui`, `--nx-font-size`, `--nx-space-1…4`             | Typography and spacing            |
| `--nx-button-size`, `--nx-panel-width`                         | Control and panel sizes           |

## Canvas background

The canvas uses, in order: a forced view `background`, the document's shared background (`editor.document.setBackground(color)`, needs `core.manage-canvas`), then the view's `defaultBackground`. The default UI passes white or `#121212` as `defaultBackground`, so the canvas follows the theme until someone sets a document background. Element colors are not inverted in dark mode.

## Narrow containers

Below 640 px of editor width (a container query, not the window), the default layout moves the toolbar to the bottom, turns panels into bottom sheets, hides the minimap and enlarges buttons to 40 px.
