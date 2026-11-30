# @drawback/ui

The default editor UI for [drawback](https://github.com/johannes-z/drawback): toolbar, style panel, layers, menus, minimap, link editor and dialogs, themable with CSS variables and translatable. Try it at [johannes-z.github.io/drawback](https://johannes-z.github.io/drawback/).

```sh
npm install @drawback/core @drawback/canvas @drawback/react @drawback/ui react react-dom
```

```tsx
import { createEditor } from '@drawback/core';
import { DefaultEditor } from '@drawback/ui';
import '@drawback/ui/styles.css';

const editor = createEditor();

export function App() {
  return <DefaultEditor editor={editor} />;
}
```

Languages other than English load on demand (`loadMessages('de')`). See the [default UI](https://github.com/johannes-z/drawback/blob/main/docs/guides/default-ui.md), [theming](https://github.com/johannes-z/drawback/blob/main/docs/guides/theming.md) and [localization](https://github.com/johannes-z/drawback/blob/main/docs/guides/i18n.md) guides.

Requires React 19.2 or later. MIT licensed.
