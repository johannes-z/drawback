# Custom elements

Custom elements are first-class document records with typed props, Standard Schema validation, a type version, and change-set participation. M2 adds optional geometry and browser renderers; tools and selection hooks arrive with later milestones.

```ts
import { createEditor, defineElement } from '@drawback/core';
import { object, string } from 'valibot';

declare module '@drawback/core' {
  interface ElementTypes {
    'example.card': { title: string };
  }
}

const cardElement = defineElement({
  type: 'example.card',
  version: 1,
  schema: object({ title: string() }),
  defaults: () => ({ title: 'Untitled' }),
  geometry: {
    shape: (element) => ({
      kind: 'rect',
      x: 0,
      y: 0,
      width: element.w,
      height: element.h,
      cornerRadius: 8,
    }),
  },
});

const editor = createEditor({ elements: [cardElement] });
const cardId = editor.elements.create({
  type: 'example.card',
  x: 0,
  y: 0,
  w: 240,
  h: 140,
  props: { title: 'Session notes' },
});

editor.elements.update(cardId, { props: { title: 'Updated notes' } });
const snapshot = editor.document.serialize();
editor.dispose();
```

Definitions and validators are registered per editor instance. A custom type needs a namespaced identifier and cannot register under the reserved `core.` namespace.

Records carry the `typeVersion` of the definition that wrote them; there are no migrations, so a record with an older version is rejected. Documents containing unregistered types preserve those records without interpreting their `props`; after registration, records of the current version are validated and revived. Invalid, older- or newer-version records remain unknown instead of being silently dropped.

## Geometry

`geometry.shape` describes a shape in the element's local coordinate space. Core applies the element's position, rotation and flips for bounds, hit testing and rendering. Definitions may also provide a `hitTest`, `bounds` override or `visualPadding`; see the [coordinate semantics](../spec/coordinates.md).

## Capabilities, handles and interactions

Definitions declare what an element can do and may add their own handles and pointer behavior:

```ts
const pinElement = defineElement({
  type: 'example.pin',
  version: 1,
  schema: object({}),
  defaults: () => ({}),
  geometry: {
    shape: (element) => ({
      kind: 'ellipse',
      cx: element.w / 2,
      cy: element.h / 2,
      rx: element.w / 2,
      ry: element.h / 2,
    }),
    filled: () => true,
  },
  capabilities: () => ({ rotate: false, resize: 'none' }),
  handles: (element) => [
    {
      id: 'stretch',
      position: { x: element.w + 12, y: element.h / 2 },
      drag: (context) => ({ w: context.element.w + context.current.x - context.start.x }),
    },
  ],
  interactions: {
    onDoubleClick: (element, event, { editor }) => openDetails(element.id),
  },
});
```

- `capabilities` returns any of `select`, `move`, `resize` (`'free' | 'uniform' | 'none'`), `rotate`, `flip`, `duplicate`, `delete`; omitted values default to allowed/`'free'`. `editor.elements.capabilities(id)` exposes the result. Unknown elements may only be selected, moved, duplicated and deleted.
- Capabilities and locks are enforced by `editor.transform.*` and the built-in commands, not only by the selection tool.
- `geometry.filled` makes the whole shape hit-testable regardless of the element style (unfilled shapes otherwise hit only near their outline unless selected).
- `handles` positions are local coordinates. Dragging a handle runs a preview gesture and commits once; `drag` receives the start record and world/local pointer positions.
- `interactions.onPointerDown` may return `'consume'`, `'pass'` or a pointer session (`{ onPointerMove, onPointerUp, onCancel }`). `onDoubleClick` and `onKeyDown` (single selected element) return `'consume'` or `'pass'`. Interactions run while a tool with `selection: true` is active.

## Custom capabilities

Register element-specific capabilities and grant them per element, layer or through a resolver:

```ts
editor.permissions.registerCapability('example.token.hp', {
  targets: ['element'],
  label: 'Edit hit points',
});
editor.elements.create({
  type: 'example.token',
  x: 0,
  y: 0,
  w: 40,
  h: 40,
  permissions: { allow: ['example.token.hp'] },
});
editor.permissions.can('example.token.hp', tokenId);
```

Custom capabilities are not part of the editor defaults, so `allow` grants them and `deny` (anywhere in the layer/group chain) removes them. Interaction hooks and custom handles require `core.interact`. See the [permissions spec](../spec/permissions.md).

## Styles, anchors and connectors (M6)

- `style: { keys, defaults? }` declares which [style keys](../spec/style.md) the type honors; `editor.styles` only applies those keys and materializes their defaults on creation. Types without a declaration support no style keys.
- `geometry.anchors(element)` exposes named connection points in local coordinates for `anchor` bindings; `compassAnchors(element)` returns `n`/`e`/`s`/`w`/`center`. `capabilities.bindable: false` prevents arrows from binding to the type.
- `connector: { endpoints, path, withEndpoints, withBindings }` turns a type into a connector that binds like `core.arrow`. See [connectors and bindings](./connectors-and-bindings.md).

## Browser rendering

Canvas drawing and optional HTML content are registered separately from the core definition through `defineRenderer` in `@drawback/canvas`. A renderer can use `renderContext.geometry.path`, the resolved style, and the read-only editor context. See the [custom renderer guide](./custom-renderer.md) for lifecycle and culling behavior.

## Runtime-only state

Use `editor.elements.runtime` for local presentation state that should not create a document revision or appear in snapshots/change sets:

```ts
editor.elements.runtime.set(cardId, { count: 1 });
const value = editor.elements.runtime.get<{ readonly count: number }>(cardId);
editor.elements.runtime.invalidate([cardId]);
```

Runtime state is removed when its element is deleted or the document is loaded again. Views subscribe to `element.runtime` to repaint, and to `element.type` to refresh cached geometry when a type is registered or unregistered; store durable content in element `props` or `data` instead.
