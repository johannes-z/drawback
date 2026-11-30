# Styling

Element styles follow the [style spec](../spec/style.md). The `editor.styles` API covers defaults, multi-element editing and copy/paste.

```ts
editor.styles.setDefaults({ strokeColor: '#1971c2', strokeWidth: 3 }); // global
editor.styles.setDefaults({ endArrowhead: 'triangle' }, { type: 'core.arrow' });
editor.styles.setDefaults({ fillStyle: 'hachure' }, { tool: 'core.rectangle' });

const ids = editor.selection.get();
const summary = editor.styles.get(ids);
if (summary.keys.strokeColor.state === 'mixed') {
  // show an indeterminate control
}

editor.styles.apply(ids, { strokeStyle: 'dashed', cornerRadius: 12 });
editor.styles.apply(ids, { strokeWidth: value }, { mergeKey: 'width-slider' }); // one undo step
editor.styles.apply(ids, { strokeColor: null }); // reset to the defaults chain

const copied = editor.styles.copy(ids[0]);
editor.styles.paste(otherIds, copied);
```

`apply` returns `{ applied, skipped }`; skipped elements carry a reason (`unsupported`, `permission`, `locked`, `missing`). Defaults are materialized when an element is created, so later default changes never restyle existing elements. `styles.subscribe` notifies style panels when defaults change.

## Supported keys

`styles.supportedKeys(type)` lists the keys a type honors. Custom elements declare them:

```ts
defineElement({
  type: 'example.card',
  // ...
  style: {
    keys: ['strokeColor', 'strokeWidth', 'fillColor', 'fillStyle', 'cornerRadius'],
    defaults: { cornerRadius: 8 },
  },
});
```

Namespaced keys (`example.glow`) can be stored in `style` for custom renderers; they are preserved, synced at leaf level and reset by `null`.

## Custom fill patterns and arrowheads

```ts
import { defineArrowhead, defineFillPattern, mountCanvas } from '@drawback/canvas';

const dots = defineFillPattern('example.dots', {
  draw: (context, _path, bounds, style) => {
    context.fillStyle = style.fillColor;
    for (let x = bounds.minX; x < bounds.maxX; x += 8)
      for (let y = bounds.minY; y < bounds.maxY; y += 8) context.fillRect(x, y, 2, 2);
  },
});

mountCanvas(editor, host, { fillPatterns: [dots] });
editor.styles.apply(ids, { fillStyle: 'example.dots' });
```

The pattern is drawn clipped to the shape in local space. `defineArrowhead(id, { draw(context, tip, direction, size, style), inset })` registers arrowheads; `inset` is the fraction of the head size the line is shortened by. Unknown ids are reported once through `render:paint` errors and fall back to a solid fill or no arrowhead.
