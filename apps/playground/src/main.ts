import { object, string } from 'valibot';
import {
  asAssetId,
  asDocumentId,
  asElementId,
  asLayerId,
  asOrderKey,
  createEditor,
  defineElement,
  defineMask,
  defineTool,
  readImageProps,
  type AssetUploader,
  type AnyEditor,
  type DocumentRecord,
  type DocumentSnapshot,
  type ElementRecord,
  type ElementTypes,
  type LayerRecord,
  type StyleKey,
} from '@drawback/core';
import { defineRenderer, detectPlatform, mountCanvas, type CanvasView } from '@drawback/canvas';
import { registerDefaultFonts } from '@drawback/fonts';
import { fontFiles } from '@drawback/fonts/assets';

declare module '@drawback/core' {
  interface ElementTypes {
    'example.counter-card': { readonly label: string };
    'example.pin': { readonly label: string };
  }
}

function requiredElement<ElementType extends Element>(selector: string): ElementType {
  const element = document.querySelector<ElementType>(selector);

  if (element === null) {
    throw new Error(`Missing playground element "${selector}".`);
  }

  return element;
}

const counterCard = defineElement({
  type: 'example.counter-card',
  version: 1,
  schema: object({ label: string() }),
  defaults: () => ({ label: 'Counter card' }),
  geometry: {
    shape: (element) => ({
      kind: 'rect',
      x: 0,
      y: 0,
      width: element.w,
      height: element.h,
      cornerRadius: 8,
    }),
    filled: () => true,
  },
  capabilities: () => ({ resize: 'uniform' }),
  handles: (element) => [
    {
      id: 'stretch',
      position: { x: element.w + 12, y: element.h / 2 },
      cursor: 'ew-resize',
      drag: (context) => ({
        w: Math.max(40, context.element.w + context.current.x - context.start.x),
      }),
    },
  ],
});

const pinElement = defineElement({
  type: 'example.pin',
  version: 1,
  schema: object({ label: string() }),
  defaults: () => ({ label: 'Pin' }),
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
  capabilities: () => ({ rotate: false, resize: 'none', flip: false }),
});

const pinRenderer = defineRenderer<ElementRecord<'example.pin', ElementTypes['example.pin']>>(
  'example.pin',
  {
    draw(context, _element, renderContext) {
      context.fillStyle = '#e8590c';
      context.fill(renderContext.geometry.path);
      context.strokeStyle = '#7a2e05';
      context.lineWidth = 2;
      context.stroke(renderContext.geometry.path);
    },
  },
);

const stampTool = defineTool({
  id: 'example.stamp',
  label: 'Stamp',
  shortcuts: ['S'],
  cursor: 'copy',
  onPointerUp(event, context) {
    if (event.dragging) {
      return;
    }

    const id = context.editor.elements.create({
      type: 'example.counter-card',
      x: event.world.x - 50,
      y: event.world.y - 30,
      w: 100,
      h: 60,
      props: { label: 'Stamped' },
    });
    context.editor.selection.set([id]);
    context.finish();
  },
});

const counterRenderer = defineRenderer<
  ElementRecord<'example.counter-card', ElementTypes['example.counter-card']>
>('example.counter-card', {
  draw(context, element, renderContext) {
    context.fillStyle = renderContext.style.fillColor;
    context.strokeStyle = renderContext.style.strokeColor;
    context.lineWidth = renderContext.style.strokeWidth;
    context.fill(renderContext.geometry.path);
    context.stroke(renderContext.geometry.path);
    context.fillStyle = '#242424';
    context.font = '12px system-ui, sans-serif';
    const runtime = renderContext.editor.elements.runtime.get<{ readonly count: number }>(
      element.id,
    );
    context.fillText(`${element.props.label}: ${runtime?.count ?? 0}`, 8, 20);
  },
  html: {
    interactive: 'when-selected',
    minZoom: 0.4,
    mount(host, element, renderContext) {
      const button = host.ownerDocument.createElement('button');
      let currentElement = element;
      let currentContext = renderContext;
      button.type = 'button';
      button.style.width = '100%';
      button.style.height = '100%';
      button.style.border = '1px solid #5b6dcb';
      button.style.borderRadius = '8px';
      button.style.background = 'rgb(225 230 255 / 90%)';
      button.style.cursor = 'pointer';
      const updateText = (): void => {
        const runtime = currentContext.editor.elements.runtime.get<{ readonly count: number }>(
          currentElement.id,
        );
        button.textContent = `${currentElement.props.label} · ${runtime?.count ?? 0}`;
      };
      const onClick = (): void => {
        const runtime = currentContext.editor.elements.runtime.get<{ readonly count: number }>(
          currentElement.id,
        ) ?? { count: 0 };
        currentContext.editor.elements.runtime.set(currentElement.id, {
          count: runtime.count + 1,
        });
        updateText();
      };
      button.addEventListener('click', onClick);
      updateText();
      host.append(button);

      return {
        update: (nextElement, nextContext) => {
          currentElement = nextElement;
          currentContext = nextContext;
          updateText();
        },
        unmount: () => button.removeEventListener('click', onClick),
      };
    },
  },
});

interface SceneOptions {
  readonly count: number;
  readonly negative?: boolean;
  readonly unknown?: boolean;
}

const layerMap = asLayerId('layer-map');
const layerTokens = asLayerId('layer-tokens');
const layerPrivate = asLayerId('layer-private');

function layerRecord(
  id: LayerRecord['id'],
  parentId: LayerRecord['parentId'],
  order: LayerRecord['order'],
  name: string,
  hidden: boolean,
  opacity: number,
  locked = false,
): LayerRecord {
  return {
    kind: 'layer',
    id,
    ...(parentId === undefined ? {} : { parentId }),
    order,
    name,
    hidden,
    locked,
    opacity,
  };
}

function createScene(name: string, options: SceneOptions): DocumentSnapshot {
  const layers: LayerRecord[] = [
    layerRecord(layerMap, undefined, asOrderKey('a0'), 'Map', false, 1),
    layerRecord(layerTokens, undefined, asOrderKey('a1'), 'Tokens', false, 0.5),
    {
      ...layerRecord(layerPrivate, layerMap, asOrderKey('a0'), 'GM only', true, 1, true),
      data: { 'example.gmOnly': true },
    },
  ];
  const records: DocumentRecord[] = [...layers];
  const typeNames = ['core.rectangle', 'core.ellipse', 'core.diamond'] as const;
  const perLayerOrder = new Map<string, number>();
  const boundedCount = Math.min(50_000, Math.max(0, options.count));

  for (let index = 0; index < boundedCount; index += 1) {
    const layerId = index % 20 === 0 ? layerPrivate : index % 5 === 0 ? layerTokens : layerMap;
    const layerKey = String(layerId);
    const orderIndex = perLayerOrder.get(layerKey) ?? 0;
    perLayerOrder.set(layerKey, orderIndex + 1);
    const type =
      options.count > 0 && index % 10 === 0
        ? 'example.counter-card'
        : (typeNames[index % typeNames.length] ?? 'core.rectangle');
    const column = index % (options.count <= 30 ? 10 : 200);
    const row = Math.floor(index / (options.count <= 30 ? 10 : 200));
    const x =
      options.count <= 30 ? (column - 5) * 80 : (options.negative ? -100 : -40) * 60 + column * 60;
    const y = options.count <= 30 ? (row - 1) * 80 : (options.negative ? -80 : -30) * 60 + row * 60;
    const base = {
      kind: 'element' as const,
      id: asElementId(`${name}-element-${index}`),
      type,
      typeVersion: 1,
      layerId,
      order: asOrderKey(`a${orderIndex.toString(36).padStart(8, '0')}`),
      x,
      y,
      w: type === 'example.counter-card' ? 100 : 40,
      h: type === 'example.counter-card' ? 60 : 40,
      rotation: (index % 8) * (Math.PI / 16),
      flipX: index % 17 === 0,
      flipY: index % 23 === 0,
      hidden: false,
      locked: false,
      opacity: 1,
      ...(layerId === layerTokens
        ? { data: { 'example.ownerId': index % 3 === 0 ? 'player-1' : 'gm' } }
        : {}),
    };

    if (type === 'example.counter-card') {
      records.push({
        ...base,
        type,
        props: { label: `Card ${index}` },
      });
    } else {
      records.push({ ...base, type, props: {} });
    }
  }

  if (options.unknown) {
    records.push({
      kind: 'element',
      id: asElementId(`${name}-unknown`),
      type: 'future.badge',
      typeVersion: 1,
      layerId: layerMap,
      order: asOrderKey('zzzzzzzz'),
      x: -180,
      y: -120,
      w: 80,
      h: 44,
      rotation: 0,
      flipX: false,
      flipY: false,
      hidden: false,
      locked: false,
      opacity: 1,
      props: { label: 'Preserved unknown type' },
      data: { 'example.source': 'playground' },
    });
  }

  return {
    format: 'interactive-canvas-document',
    formatVersion: 1,
    id: asDocumentId(`playground-${name}`),
    records,
  };
}

const initialScene = createScene('tiny', { count: 30 });
const platform = detectPlatform();
const hexagonMask = defineMask('example.hexagon', {
  shape: (width, height) => ({
    kind: 'polygon',
    points: [
      { x: width / 4, y: 0 },
      { x: (3 * width) / 4, y: 0 },
      { x: width, y: height / 2 },
      { x: (3 * width) / 4, y: height },
      { x: width / 4, y: height },
      { x: 0, y: height / 2 },
    ],
  }),
});
const editorA = createEditor({
  elements: [counterCard, pinElement],
  platform,
  tools: [stampTool],
  masks: [hexagonMask],
});
const editorB = createEditor({
  elements: [counterCard, pinElement],
  platform,
  masks: [hexagonMask],
});
const devUploader: AssetUploader = {
  async upload(file, context) {
    const response = await fetch('/uploads', {
      method: 'POST',
      body: file as unknown as Blob,
      headers: { 'Content-Type': context.mime },
      signal: context.signal as AbortSignal,
    });

    if (!response.ok) {
      throw new Error(`Upload failed with HTTP ${response.status}`);
    }

    return (await response.json()) as { src: string };
  },
};

for (const editor of [editorA, editorB]) {
  editor.assets.configure({ uploader: devUploader });
}
registerDefaultFonts(editorA, { files: fontFiles });
registerDefaultFonts(editorB, { files: fontFiles });
editorA.document.load(initialScene);
editorB.document.load(initialScene);

for (const editor of [editorA, editorB]) {
  editor.transact(
    (transaction) =>
      transaction.elements.create({
        type: 'example.pin',
        id: asElementId('tiny-pin'),
        layerId: asLayerId('layer-map'),
        x: 380,
        y: 120,
        w: 28,
        h: 28,
        props: { label: 'Pin' },
      }),
    { history: 'skip' },
  );
}
const canvasA = requiredElement<HTMLElement>('#canvas-a');
const canvasB = requiredElement<HTMLElement>('#canvas-b');

const viewOptions = {
  renderers: [counterRenderer, pinRenderer],
  fonts: { preload: ['core.sans', 'core.hand'] },
};
let viewA: CanvasView = mountCanvas(editorA, canvasA, viewOptions);
let viewB = mountCanvas(editorB, canvasB, viewOptions);
let secondMounted = true;
let centeredElement = editorA.elements.query({ type: 'example.counter-card' })[0];

const sceneSelect = requiredElement<HTMLSelectElement>('#scene');
const loadSceneButton = requiredElement<HTMLButtonElement>('#load-scene');
const pointerReadout = requiredElement<HTMLElement>('#pointer-readout');
const hitReadout = requiredElement<HTMLElement>('#hit-readout');
const statsReadout = requiredElement<HTMLElement>('#stats');
const statsBReadout = requiredElement<HTMLElement>('#stats-b');
const wheelZoom = requiredElement<HTMLInputElement>('#wheel-zoom');
const toggleSpace = requiredElement<HTMLInputElement>('#toggle-space');
const toggleSecond = requiredElement<HTMLButtonElement>('#toggle-second');

function selectedScene(name: string): DocumentSnapshot {
  switch (name) {
    case 'tiny':
      return createScene('tiny', { count: 30 });
    case 'mixed-10k':
      return createScene('mixed-10k', { count: 10_000 });
    case 'mixed-50k':
      return createScene('mixed-50k', { count: 50_000 });
    case 'layers':
      return createScene('layers', { count: 400 });
    case 'unknown':
      return createScene('unknown', { count: 120, unknown: true });
    case 'negative':
      return createScene('negative', { count: 500, negative: true });
    case 'text':
      return createScene('text', { count: 0 });
    case 'images':
      return createScene('images', { count: 0 });
    default:
      return createScene('mixed-1k', { count: 1_000 });
  }
}

function loadScene(name = sceneSelect.value): void {
  const snapshot = selectedScene(name);
  editorA.document.load(snapshot);
  editorB.document.load(snapshot);

  if (name === 'text') {
    for (const editor of [editorA, editorB]) {
      addTextSamples(editor);
    }
  }

  if (name === 'grid') {
    for (const editor of [editorA, editorB]) {
      addGridSamples(editor);
    }
  }

  if (name === 'images') {
    for (const editor of [editorA, editorB]) {
      addImageSamples(editor);
    }
  }

  centeredElement = editorA.elements.query({ type: 'example.counter-card' })[0];

  void editorA.viewport.zoomToFit({ padding: 48 });
  void editorB.viewport.zoomToFit({ padding: 48 });
}

const TEXT_SAMPLES: readonly (readonly [string, string])[] = [
  ['latin', 'Grüße aus München – Übermäßig schön'],
  ['arabic', 'مرحبا بالعالم'],
  ['hebrew', 'שלום עולם'],
  ['emoji', 'Family 👩‍👩‍👧 flags 🇩🇪🇯🇵'],
  ['devanagari', 'नमस्ते दुनिया'],
  ['thai', 'สวัสดีชาวโลก'],
  ['cjk', '日本語のテキストと中文和한국어'],
];

function addTextSamples(editor: AnyEditor): void {
  editor.transact(
    (transaction) => {
      TEXT_SAMPLES.forEach(([id, text], index) => {
        transaction.elements.create({
          type: 'core.text',
          id: asElementId(`text-${id}`),
          layerId: asLayerId('layer-map'),
          x: 40,
          y: 40 + index * 44,
          w: 1,
          h: 1,
          props: { text, sizing: 'auto' },
        });
      });
      transaction.elements.create({
        type: 'core.text',
        id: asElementId('text-wrapped'),
        layerId: asLayerId('layer-map'),
        x: 460,
        y: 40,
        w: 220,
        h: 1,
        props: {
          text: 'Fixed-width text wraps at its box width and grows in height as you type.',
          sizing: 'fixed',
        },
        style: { fontFamily: 'core.hand', fontSize: 28 },
      });
      transaction.elements.create({
        type: 'core.rectangle',
        id: asElementId('text-box'),
        layerId: asLayerId('layer-map'),
        x: 460,
        y: 260,
        w: 200,
        h: 80,
        label: { text: 'Shape label' },
        style: { fillStyle: 'solid', fillColor: '#ffec99' },
      });
      transaction.elements.create({
        type: 'core.arrow',
        id: asElementId('text-arrow'),
        layerId: asLayerId('layer-map'),
        x: 460,
        y: 420,
        w: 240,
        h: 60,
        props: {
          points: [
            [0, 0],
            [120, 60],
            [240, 0],
          ],
          curved: true,
        },
        label: { text: 'Connector label' },
      });
    },
    { history: 'skip' },
  );
}

function addGridSamples(editor: AnyEditor): void {
  editor.grid.set({ type: 'hex-pointy', size: 30, origin: { x: 0, y: 0 } }, { history: 'skip' });
  editor.transact(
    (transaction) => {
      const colors = ['#e03131', '#2f9e44', '#1971c2', '#f08c00'];
      const cells = [
        { q: 1, r: 1 },
        { q: 3, r: 1 },
        { q: 2, r: 3 },
        { q: 5, r: 2 },
      ];

      cells.forEach((cell, index) => {
        const center = editor.grid.cellCenter(cell) ?? { x: 0, y: 0 };
        transaction.elements.create({
          type: 'core.ellipse',
          id: asElementId(`token-${index}`),
          layerId: asLayerId('layer-map'),
          x: center.x - 20,
          y: center.y - 20,
          w: 40,
          h: 40,
          aspectLocked: true,
          style: {
            fillStyle: 'solid',
            fillColor: colors[index] ?? '#868e96',
            strokeColor: '#1b1b1f',
          },
        });
      });
    },
    { history: 'skip' },
  );
}

function addImageSamples(editor: AnyEditor): void {
  editor.transact(
    (transaction) => {
      const asset = (id: string, src: string, width: number, height: number) =>
        transaction.assets.create({
          id: asAssetId(id),
          type: 'image',
          status: 'ready',
          src,
          mime: 'image/png',
          width,
          height,
        });
      asset('asset-gradient', '/samples/gradient.png', 400, 200);
      asset('asset-quadrants', '/samples/quadrants.png', 200, 200);
      asset('asset-slow', '/samples/checker.png?delay=1500', 256, 256);
      asset('asset-broken', '/samples/does-not-exist.png', 100, 100);
      const image = (
        id: string,
        assetId: string,
        x: number,
        y: number,
        w: number,
        h: number,
        extra: Record<string, unknown> = {},
      ) =>
        transaction.elements.create({
          type: 'core.image',
          id: asElementId(id),
          layerId: asLayerId('layer-map'),
          x,
          y,
          w,
          h,
          aspectLocked: true,
          props: {
            assetId,
            naturalWidth:
              assetId === 'asset-quadrants' ? 200 : assetId === 'asset-gradient' ? 400 : 256,
            naturalHeight:
              assetId === 'asset-gradient' ? 200 : assetId === 'asset-quadrants' ? 200 : 256,
            ...extra,
          },
        } as never);
      image('image-plain', 'asset-gradient', 40, 40, 200, 100);
      image('image-shared', 'asset-gradient', 260, 40, 120, 60, { mask: 'ellipse' });
      image('image-cropped', 'asset-quadrants', 400, 40, 100, 100, {
        crop: { x: 0, y: 0, width: 100, height: 100 },
      });
      image('image-diamond', 'asset-quadrants', 40, 180, 120, 120, { mask: 'diamond' });
      image('image-hexagon', 'asset-quadrants', 180, 180, 120, 120, { mask: 'example.hexagon' });
      image('image-slow', 'asset-slow', 320, 180, 120, 120);
      transaction.elements.create({
        type: 'core.image',
        id: asElementId('image-broken'),
        layerId: asLayerId('layer-map'),
        x: 460,
        y: 180,
        w: 100,
        h: 100,
        props: { assetId: 'asset-broken', naturalWidth: 100, naturalHeight: 100 },
      } as never);
      transaction.elements.create({
        type: 'core.image',
        id: asElementId('image-missing'),
        layerId: asLayerId('layer-map'),
        x: 460,
        y: 300,
        w: 100,
        h: 60,
        props: { assetId: 'asset-nowhere', naturalWidth: 100, naturalHeight: 60 },
      } as never);
    },
    { history: 'skip' },
  );
}

loadSceneButton.addEventListener('click', () => loadScene());

const addableTypes = ['core.rectangle', 'core.ellipse', 'core.diamond'] as const;
let addedShapes = 0;

document.querySelector<HTMLButtonElement>('#add-shape')?.addEventListener('click', () => {
  const visible = editorA.viewport.visibleBounds();
  const type = addableTypes[addedShapes % addableTypes.length] ?? 'core.rectangle';
  addedShapes += 1;
  editorA.elements.create({
    type,
    x: (visible.minX + visible.maxX) / 2 - 40 + (addedShapes % 5) * 12,
    y: (visible.minY + visible.maxY) / 2 - 30 + (addedShapes % 5) * 12,
    w: 80,
    h: 60,
    style: { fillColor: '#a5d8ff', fillStyle: 'solid', strokeColor: '#1971c2' },
  });
});

document.querySelector<HTMLButtonElement>('#zoom-in')?.addEventListener('click', () => {
  void editorA.viewport.zoomIn();
});
document.querySelector<HTMLButtonElement>('#zoom-out')?.addEventListener('click', () => {
  void editorA.viewport.zoomOut();
});
document.querySelector<HTMLButtonElement>('#zoom-fit')?.addEventListener('click', () => {
  void editorA.viewport.zoomToFit({ padding: 48 });
});
document.querySelector<HTMLButtonElement>('#zoom-reset')?.addEventListener('click', () => {
  void editorA.viewport.resetZoom();
});
document.querySelector<HTMLButtonElement>('#center-element')?.addEventListener('click', () => {
  if (centeredElement !== undefined) {
    void editorA.viewport.centerOn(centeredElement.id);
  }
});
document.querySelector<HTMLButtonElement>('#zoom-in-b')?.addEventListener('click', () => {
  void editorB.viewport.zoomIn();
});

wheelZoom.addEventListener('change', () => {
  editorA.viewport.navigation.set({ wheel: wheelZoom.checked ? 'zoom' : 'pan' });
});
toggleSpace.addEventListener('change', () => {
  editorA.viewport.navigation.set({ spacePan: toggleSpace.checked });
});

toggleSecond.addEventListener('click', () => {
  if (secondMounted) {
    viewB.dispose();
    secondMounted = false;
    toggleSecond.textContent = 'Mount editor B';
  } else {
    viewB = mountCanvas(editorB, canvasB, viewOptions);
    secondMounted = true;
    toggleSecond.textContent = 'Unmount editor B';
  }
});

let lastClientPoint: { readonly x: number; readonly y: number } | undefined;

const updatePointerReadout = (): void => {
  if (lastClientPoint === undefined) {
    return;
  }

  const screen = viewA.clientToScreen(lastClientPoint.x, lastClientPoint.y);
  const world = editorA.viewport.screenToWorld(screen);
  pointerReadout.textContent = `Screen ${screen.x.toFixed(1)}, ${screen.y.toFixed(1)} · World ${world.x.toFixed(1)}, ${world.y.toFixed(1)}`;
};

canvasA.addEventListener('pointermove', (event) => {
  lastClientPoint = { x: event.clientX, y: event.clientY };
  updatePointerReadout();
});

canvasA.addEventListener('click', (event) => {
  lastClientPoint = { x: event.clientX, y: event.clientY };
  const screen = viewA.clientToScreen(event.clientX, event.clientY);
  const world = editorA.viewport.screenToWorld(screen);
  const hits = editorA.elements.hitTest(world, { limit: 3 });
  hitReadout.textContent = `Hit: ${hits.join(', ') || 'none'}`;
});

editorA.events.on('viewport.change', updatePointerReadout);

const toolbar = requiredElement<HTMLElement>('#toolbar');
const selectionReadout = requiredElement<HTMLElement>('#selection-readout');
const historyReadout = requiredElement<HTMLElement>('#history-readout');

function toolbarButton(label: string, testId: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.dataset.testid = testId;
  button.addEventListener('click', () => {
    onClick();
    viewA.invalidate();
  });
  toolbar.append(button);
  return button;
}

function runCommand(editor: AnyEditor, id: string, args?: unknown): void {
  if (editor.commands.canExecute(id, args)) {
    editor.commands.execute(id, args);
  }
}

const toolButtons = editorA.tools.list().map((tool) => ({
  id: tool.id,
  button: toolbarButton(
    `${tool.label ?? tool.id}${tool.shortcuts[0] === undefined ? '' : ` (${tool.shortcuts[0]})`}`,
    `tool-${tool.id}`,
    () => editorA.tools.activate(tool.id),
  ),
}));
const lockButton = toolbarButton('Tool lock (Q)', 'tool-lock', () =>
  editorA.tools.setLocked(!editorA.tools.locked()),
);
const commandButtons: {
  readonly id: string;
  readonly args?: unknown;
  readonly button: HTMLButtonElement;
}[] = [
  ['core.undo', 'Undo', undefined],
  ['core.redo', 'Redo', undefined],
  ['core.delete', 'Delete', undefined],
  ['core.duplicate', 'Duplicate', undefined],
  ['core.flipHorizontal', 'Flip H', undefined],
  ['core.flipVertical', 'Flip V', undefined],
  ['core.align', 'Align left', { edge: 'left' }],
  ['core.distribute', 'Distribute H', { axis: 'horizontal' }],
  ['core.image.crop', 'Crop', undefined],
  ['core.image.resetCrop', 'Reset crop', undefined],
  ['core.image.replace', 'Replace image', undefined],
].map(([id, label, args]) => ({
  id: String(id),
  args,
  button: toolbarButton(String(label), `command-${String(id)}`, () =>
    runCommand(editorA, String(id), args),
  ),
}));
const shortcutLabel = document.createElement('label');
const shortcutToggle = document.createElement('input');
shortcutToggle.type = 'checkbox';
shortcutToggle.checked = true;
shortcutToggle.dataset.testid = 'toggle-shortcuts';
shortcutToggle.addEventListener('change', () => {
  editorA.input.setEnabled({ shortcuts: shortcutToggle.checked });
});
shortcutLabel.append(shortcutToggle, ' Shortcuts');
toolbar.append(shortcutLabel);

const maskSelect = document.createElement('select');
maskSelect.dataset.testid = 'image-mask';
maskSelect.title = 'Image mask';

for (const mask of ['rect', 'ellipse', 'diamond', 'example.hexagon']) {
  const option = document.createElement('option');
  option.value = mask;
  option.textContent = `Mask: ${mask.replace('example.', '')}`;
  maskSelect.append(option);
}

maskSelect.addEventListener('change', () => {
  const images = editorA.selection
    .get()
    .filter((id) => editorA.elements.get(id)?.type === 'core.image');

  if (images.length > 0) {
    editorA.images.setMask(images, maskSelect.value);
  }
});
const urlInput = document.createElement('input');
urlInput.type = 'url';
urlInput.placeholder = 'Image URL';
urlInput.dataset.testid = 'image-url';
urlInput.size = 14;
urlInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || urlInput.value.trim() === '') {
    return;
  }

  const url = urlInput.value.trim();
  urlInput.value = '';
  void editorA.images
    .insert({ url, source: 'url' })
    .then((id) => editorA.selection.set([id]))
    .catch((error: unknown) => {
      explainReadout.textContent = `Image URL failed: ${error instanceof Error ? error.message : String(error)}`;
    });
});
toolbar.append(maskSelect, urlInput);

function updateToolbar(): void {
  const active = editorA.tools.active();

  for (const { id, button } of toolButtons) {
    button.setAttribute('aria-pressed', String(id === active));
  }

  lockButton.setAttribute('aria-pressed', String(editorA.tools.locked()));

  for (const { id, args, button } of commandButtons) {
    button.disabled = !editorA.commands.canExecute(id, args);
  }

  const image = editorA.selection
    .get()
    .map((id) => editorA.elements.get(id))
    .find((element) => element?.type === 'core.image');
  maskSelect.disabled = image === undefined;

  if (image !== undefined) {
    maskSelect.value = readImageProps(image).mask ?? 'rect';
  }

  const selection = editorA.selection.get();
  selectionReadout.textContent = `Selection: ${selection.length === 0 ? '—' : selection.join(', ')}`;
  historyReadout.textContent = `History: ${editorA.history.entries().length} / redo ${editorA.history.redoEntries().length}`;
}

const stylePanel = requiredElement<HTMLElement>('#style-panel');
const MIXED = '__mixed';
const ARROWHEAD_OPTIONS = [
  'none',
  'arrow',
  'triangle',
  'triangle-outline',
  'circle',
  'circle-outline',
  'diamond',
  'diamond-outline',
  'bar',
];
const styleControls: readonly {
  readonly key: StyleKey;
  readonly label: string;
  readonly values: readonly (string | number)[];
}[] = [
  {
    key: 'strokeColor',
    label: 'Stroke',
    values: ['#1b1b1f', '#e03131', '#2f9e44', '#1971c2', '#f08c00'],
  },
  { key: 'strokeWidth', label: 'W', values: [1, 2, 4, 8] },
  { key: 'strokeStyle', label: 'Style', values: ['solid', 'dashed', 'dotted'] },
  { key: 'fillStyle', label: 'Fill', values: ['none', 'solid', 'hachure', 'cross-hatch'] },
  {
    key: 'fillColor',
    label: 'Bg',
    values: ['#ffffff', '#ffc9c9', '#b2f2bb', '#a5d8ff', '#ffec99'],
  },
  { key: 'cornerRadius', label: 'R', values: [0, 8, 24] },
  { key: 'startArrowhead', label: 'Start', values: ARROWHEAD_OPTIONS },
  { key: 'endArrowhead', label: 'End', values: ARROWHEAD_OPTIONS },
  { key: 'fontFamily', label: 'Font', values: ['core.sans', 'core.hand', 'core.mono'] },
  { key: 'fontSize', label: 'Size', values: [16, 20, 28, 36] },
  { key: 'fontWeight', label: 'Weight', values: [400, 700] },
  { key: 'fontStyle', label: 'Italic', values: ['normal', 'italic'] },
  {
    key: 'textColor',
    label: 'Text',
    values: ['#1e1e1e', '#e03131', '#2f9e44', '#1971c2'],
  },
  { key: 'textAlign', label: 'Align', values: ['left', 'center', 'right'] },
  { key: 'verticalAlign', label: 'V-align', values: ['top', 'middle', 'bottom'] },
];
const ARROW_DEFAULT_KEYS: readonly StyleKey[] = ['startArrowhead', 'endArrowhead'];

const styleSelects = styleControls.map((control) => {
  const label = document.createElement('label');
  const select = document.createElement('select');
  select.dataset.testid = `style-${control.key}`;
  const mixed = document.createElement('option');
  mixed.value = MIXED;
  mixed.textContent = 'mixed';
  mixed.disabled = true;
  select.append(mixed);

  for (const value of control.values) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = String(value);
    select.append(option);
  }

  select.addEventListener('change', () => {
    const raw = control.values.find((value) => String(value) === select.value);

    if (raw === undefined) {
      return;
    }

    const selection = editorA.selection.get();

    if (selection.length > 0) {
      editorA.styles.apply(selection, { [control.key]: raw });
    } else {
      editorA.styles.setDefaults(
        { [control.key]: raw },
        ARROW_DEFAULT_KEYS.includes(control.key) ? { type: 'core.arrow' } : {},
      );
    }

    updateStylePanel();
    viewA.invalidate();
  });
  label.append(`${control.label} `, select);
  stylePanel.append(label);
  return { control, select };
});

function updateStylePanel(): void {
  const selection = editorA.selection.get();
  const summary = selection.length > 0 ? editorA.styles.get(selection) : undefined;

  for (const { control, select } of styleSelects) {
    if (summary === undefined) {
      const defaults = editorA.styles.defaults(
        ARROW_DEFAULT_KEYS.includes(control.key) ? { type: 'core.arrow' } : {},
      );
      select.disabled = false;
      select.value = String(defaults[control.key]);
      continue;
    }

    const entry = summary.keys[control.key];
    select.disabled = entry.state === 'unsupported';
    select.value = entry.state === 'uniform' ? String(entry.value) : MIXED;
  }
}

const panel = requiredElement<HTMLElement>('#panel');
const explainReadout = requiredElement<HTMLElement>('#explain-readout');

function readActor(actor: unknown): { readonly role: string; readonly id: string } {
  if (actor === null || typeof actor !== 'object') {
    return { role: 'gm', id: 'gm' };
  }

  const role: unknown = Reflect.get(actor, 'role');
  const id: unknown = Reflect.get(actor, 'id');
  return { role: typeof role === 'string' ? role : 'gm', id: typeof id === 'string' ? id : 'gm' };
}

function gmOnlyLayer(layerId: LayerRecord['id'] | undefined): boolean {
  const visited = new Set<string>();
  let current = layerId === undefined ? undefined : editorA.layers.get(layerId);

  while (current !== undefined && !visited.has(current.id)) {
    visited.add(current.id);

    if (current.data?.['example.gmOnly'] === true) {
      return true;
    }

    current = current.parentId === undefined ? undefined : editorA.layers.get(current.parentId);
  }

  return false;
}

editorA.permissions.setResolver((target, computed, context) => {
  const actor = readActor(context.actor);

  if (actor.role !== 'player' || target.record === undefined) {
    return computed;
  }

  if (target.record.kind === 'layer') {
    return gmOnlyLayer(target.record.id) ? computed.without('core.view', 'core.create') : computed;
  }

  if (target.record.kind !== 'element') {
    return computed;
  }

  if (gmOnlyLayer(target.record.layerId)) {
    return computed.without('core.view', 'core.select');
  }

  return target.record.data?.['example.ownerId'] === actor.id
    ? computed
    : computed.without('core.move', 'core.resize', 'core.rotate', 'core.flip', 'core.delete');
});

function panelButton(label: string, testId: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.dataset.testid = testId;
  button.addEventListener('click', () => {
    try {
      onClick();
    } catch (error) {
      explainReadout.textContent = error instanceof Error ? error.message : String(error);
    }
  });
  return button;
}

function layerDepth(layer: LayerRecord): number {
  let depth = 0;
  let parent = layer.parentId === undefined ? undefined : editorA.layers.get(layer.parentId);

  while (parent !== undefined && depth < 16) {
    depth += 1;
    parent = parent.parentId === undefined ? undefined : editorA.layers.get(parent.parentId);
  }

  return depth;
}

function renderPanel(): void {
  const active = editorA.layers.active();
  const rows = [...editorA.layers.list()].reverse().map((layer) => {
    const row = document.createElement('div');
    row.className = 'layer-row';
    row.dataset.testid = `layer-${layer.id}`;
    row.style.paddingLeft = `${layerDepth(layer) * 14}px`;
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'active-layer';
    radio.checked = layer.id === active;
    radio.dataset.testid = `layer-active-${layer.id}`;
    radio.addEventListener('change', () => editorA.layers.setActive(layer.id));
    const name = document.createElement('span');
    name.textContent = layer.name;
    name.className = editorA.permissions.can('core.view', { layer: layer.id }) ? '' : 'restricted';
    const visible = document.createElement('input');
    visible.type = 'checkbox';
    visible.checked = !layer.hidden;
    visible.title = 'Visible';
    visible.dataset.testid = `layer-visible-${layer.id}`;
    visible.addEventListener('change', () => editorA.layers.setVisible(layer.id, visible.checked));
    const locked = document.createElement('input');
    locked.type = 'checkbox';
    locked.checked = layer.locked;
    locked.title = 'Locked';
    locked.dataset.testid = `layer-locked-${layer.id}`;
    locked.addEventListener('change', () => editorA.layers.setLocked(layer.id, locked.checked));
    const opacity = document.createElement('input');
    opacity.type = 'range';
    opacity.min = '0';
    opacity.max = '1';
    opacity.step = '0.1';
    opacity.value = String(layer.opacity);
    opacity.title = 'Opacity';
    opacity.dataset.testid = `layer-opacity-${layer.id}`;
    opacity.addEventListener('change', () =>
      editorA.layers.setOpacity(layer.id, Number(opacity.value)),
    );
    row.append(
      radio,
      name,
      visible,
      locked,
      opacity,
      panelButton('↑', `layer-up-${layer.id}`, () => {
        const siblings = editorA.layers.list().filter((entry) => entry.parentId === layer.parentId);
        const index = siblings.findIndex((entry) => entry.id === layer.id);
        const above = siblings[index + 1];

        if (above !== undefined) {
          editorA.layers.move(layer.id, { after: above.id });
        }
      }),
      panelButton('↓', `layer-down-${layer.id}`, () => {
        const siblings = editorA.layers.list().filter((entry) => entry.parentId === layer.parentId);
        const index = siblings.findIndex((entry) => entry.id === layer.id);
        const below = siblings[index - 1];

        if (below !== undefined) {
          editorA.layers.move(layer.id, { before: below.id });
        }
      }),
      panelButton('Move here', `layer-move-here-${layer.id}`, () =>
        runCommand(editorA, 'core.moveToLayer', { layerId: layer.id }),
      ),
      panelButton('✕', `layer-delete-${layer.id}`, () => {
        const fallback = editorA.layers.list().find((entry) => entry.id !== layer.id);
        editorA.layers.delete(
          layer.id,
          fallback === undefined ? { elements: 'delete' } : { elements: 'move', to: fallback.id },
        );
      }),
    );
    return row;
  });
  const actions = document.createElement('div');
  actions.className = 'panel-actions';
  actions.append(
    panelButton('Add layer', 'layer-add', () => {
      editorA.layers.setActive(
        editorA.layers.create({ name: `Layer ${editorA.layers.list().length + 1}` }),
      );
    }),
    panelButton('Group (Ctrl+G)', 'group-selection', () => runCommand(editorA, 'core.group')),
    panelButton('Ungroup', 'ungroup-selection', () => runCommand(editorA, 'core.ungroup')),
    panelButton('Forward', 'order-forward', () => runCommand(editorA, 'core.bringForward')),
    panelButton('Backward', 'order-backward', () => runCommand(editorA, 'core.sendBackward')),
  );
  const groups = document.createElement('div');
  groups.dataset.testid = 'group-summary';
  groups.textContent = `Groups: ${editorA.groups.list().length} · editing ${editorA.selection.editingGroup() ?? '—'}`;
  panel.replaceChildren(actions, ...rows, groups);

  const selected = editorA.selection.get()[0];
  const explanation =
    selected === undefined ? undefined : editorA.permissions.explain('core.move', selected);
  explainReadout.textContent =
    explanation === undefined
      ? 'Permission: —'
      : `Move ${explanation.allowed ? 'allowed' : `denied (${explanation.reason}${explanation.source === undefined ? '' : ` by ${explanation.source.kind} ${explanation.source.id}`})`}`;
}

const roleSelect = requiredElement<HTMLSelectElement>('#role');
const modeSelect = requiredElement<HTMLSelectElement>('#mode');
roleSelect.addEventListener('change', () => {
  editorA.permissions.setActor(
    roleSelect.value === 'player' ? { role: 'player', id: 'player-1' } : { role: 'gm', id: 'gm' },
  );
});
modeSelect.addEventListener('change', () => editorA.modes.set(modeSelect.value));

for (const name of [
  'layer.change',
  'layer.active',
  'group.change',
  'selection.change',
  'permissions.change',
  'mode.change',
] as const) {
  editorA.events.on(name, () => {
    renderPanel();
    updateToolbar();
  });
}

renderPanel();

editorA.events.on('tool.change', updateToolbar);
editorA.events.on('history.change', updateToolbar);
editorA.events.on('selection.change', updateToolbar);
editorA.events.on('document.change', updateToolbar);
updateToolbar();
editorA.events.on('selection.change', updateStylePanel);
editorA.events.on('document.change', updateStylePanel);
editorA.styles.subscribe(updateStylePanel);
updateStylePanel();

window.setInterval(() => {
  const statsA = viewA.stats();
  const statsB = viewB.stats();
  const stateA = editorA.viewport.get();
  statsReadout.textContent = `zoom ${stateA.zoom.toFixed(2)} · drawn ${statsA.drawn} · culled ${statsA.culled} · html ${statsA.htmlViews} · ${statsA.frameTimeMs.toFixed(1)} ms`;
  statsBReadout.textContent = `B ${editorB.viewport.get().zoom.toFixed(2)} / ${statsB.drawn}`;
}, 250);

function mountDisposeCycles(count: number): number {
  viewA.dispose();

  for (let index = 0; index < count; index += 1) {
    const temporaryView = mountCanvas(editorA, canvasA, viewOptions);
    temporaryView.dispose();
  }

  viewA = mountCanvas(editorA, canvasA, viewOptions);
  return canvasA.querySelectorAll('[data-testid="canvas-root"]').length;
}

const gridPanel = requiredElement<HTMLElement>('#grid-panel');

function gridControl<Element extends HTMLInputElement | HTMLSelectElement>(
  label: string,
  element: Element,
  testId: string,
): Element {
  const wrapper = document.createElement('label');
  element.dataset.testid = testId;
  wrapper.append(`${label} `, element);
  gridPanel.append(wrapper);
  return element;
}

const gridType = gridControl('Grid', document.createElement('select'), 'grid-type');

for (const type of ['none', 'square', 'dot', 'hex-pointy', 'hex-flat']) {
  const option = document.createElement('option');
  option.value = type;
  option.textContent = type;
  gridType.append(option);
}

const numberInput = (value: number, step: number): HTMLInputElement => {
  const input = document.createElement('input');
  input.type = 'number';
  input.value = String(value);
  input.step = String(step);
  return input;
};
const gridSize = gridControl('Size', numberInput(20, 5), 'grid-size');
const gridRotation = gridControl('Rotation°', numberInput(0, 5), 'grid-rotation');
const gridMajor = gridControl('Major every', numberInput(0, 1), 'grid-major');
const gridColor = gridControl('Color', document.createElement('input'), 'grid-color');
gridColor.type = 'color';
gridColor.value = '#868e96';
const gridVisible = gridControl('Visible', document.createElement('input'), 'grid-visible');
gridVisible.type = 'checkbox';
const snapEnabled = gridControl('Snapping', document.createElement('input'), 'snap-enabled');
snapEnabled.type = 'checkbox';
const snapObjects = gridControl('Object snap', document.createElement('input'), 'snap-objects');
snapObjects.type = 'checkbox';

const applyGrid = (): void => {
  try {
    if (gridType.value === 'none') {
      editorA.grid.clear();
      return;
    }

    const major = Number(gridMajor.value);
    editorA.grid.set({
      type: gridType.value as 'square',
      size: Number(gridSize.value),
      rotation: (Number(gridRotation.value) * Math.PI) / 180,
      color: gridColor.value,
      visible: gridVisible.checked,
      majorEvery: major >= 1 ? major : undefined,
    });
  } catch (error) {
    explainReadout.textContent = error instanceof Error ? error.message : String(error);
  }
};

for (const control of [gridType, gridSize, gridRotation, gridMajor, gridColor, gridVisible]) {
  control.addEventListener('change', applyGrid);
}

snapEnabled.addEventListener('change', () =>
  editorA.snapping.configure({ enabled: snapEnabled.checked }),
);
snapObjects.addEventListener('change', () =>
  editorA.snapping.configure({ objects: snapObjects.checked }),
);

function updateGridPanel(): void {
  const grid = editorA.grid.get();
  gridType.value = grid.type;
  gridSize.value = String(grid.size);
  gridRotation.value = String(Math.round((grid.rotation * 180) / Math.PI));
  gridMajor.value = String(grid.majorEvery ?? 0);
  gridColor.value = /^#[0-9a-f]{6}$/i.test(grid.color) ? grid.color : '#868e96';
  gridVisible.checked = grid.type === 'none' ? true : grid.visible;
  const snapping = editorA.snapping.settings();
  snapEnabled.checked = snapping.enabled;
  snapObjects.checked = snapping.objects;
}

editorA.events.on('grid.change', updateGridPanel);
editorA.events.on('snapping.change', updateGridPanel);
updateGridPanel();

const fontReadout = requiredElement<HTMLElement>('#font-readout');

function updateFontReadout(): void {
  fontReadout.textContent = `Fonts: ${['core.sans', 'core.hand']
    .map((id) => `${id.slice(5)} ${editorA.fonts.status(id)}`)
    .join(', ')}`;
}

editorA.events.on('font.status', updateFontReadout);
updateFontReadout();

const assetReadout = requiredElement<HTMLElement>('#asset-readout');

function updateAssetReadout(): void {
  const counts = new Map<string, number>();

  for (const asset of editorA.assets.list()) {
    const state = editorA.assets.state(asset.id);
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }

  const parts = [...counts].map(([state, count]) => `${count} ${state}`);
  assetReadout.textContent = `Assets: ${parts.length === 0 ? '—' : parts.join(', ')} · unreferenced ${editorA.assets.unreferenced().length}`;
}

for (const name of ['asset.state', 'asset.upload', 'document.change', 'document.load'] as const) {
  editorA.events.on(name, () => updateAssetReadout());
}

updateAssetReadout();

function remountB(options: { readonly memoryBudget?: number } = {}): CanvasView {
  if (secondMounted) {
    viewB.dispose();
  }

  viewB = mountCanvas(editorB, canvasB, {
    ...viewOptions,
    ...(options.memoryBudget === undefined
      ? {}
      : { images: { memoryBudget: options.memoryBudget } }),
  });
  secondMounted = true;
  return viewB;
}

const ioPanel = requiredElement<HTMLElement>('#io-panel');
const ioReadout = document.createElement('span');
ioReadout.dataset.testid = 'io-readout';
ioReadout.textContent = 'IO: —';

function download(name: string, data: Blob | string, type = 'application/json'): void {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function ioAction(label: string, testId: string, run: () => Promise<string> | string): void {
  const button = document.createElement('button');
  button.textContent = label;
  button.dataset.testid = testId;
  button.addEventListener('click', () => {
    void Promise.resolve()
      .then(run)
      .then(
        (message) => (ioReadout.textContent = `IO: ${message}`),
        (error: unknown) =>
          (ioReadout.textContent = `IO: ${error instanceof Error ? error.message : String(error)}`),
      );
  });
  ioPanel.append(button);
}

ioAction('Copy', 'copy', async () => {
  await editorA.commands.execute('core.copy');
  return `copied ${editorA.clipboard.current()?.elements.length ?? 0}`;
});
ioAction('Cut', 'cut', async () => {
  await editorA.commands.execute('core.cut');
  return `cut ${editorA.clipboard.current()?.elements.length ?? 0}`;
});
ioAction('Paste', 'paste', async () => {
  await editorA.commands.execute('core.paste');
  return `pasted ${editorA.selection.get().length}`;
});
ioAction('Paste A→B', 'paste-a-to-b', () => {
  const payload = editorA.clipboard.current() ?? editorA.clipboard.copy();
  return `pasted ${editorB.clipboard.paste(payload).elementIds.length} into B`;
});
ioAction('PNG', 'export-png', async () => {
  const selection = editorA.selection.get().length > 0;
  const result = await viewA.exportImage({
    format: 'png',
    bounds: selection ? 'selection' : 'content',
  });
  download('canvas.png', result.blob as Blob);
  return `PNG ${result.width}×${result.height}${result.warnings.length > 0 ? ` (${result.warnings.length} warnings)` : ''}`;
});
ioAction('SVG', 'export-svg', async () => {
  const selection = editorA.selection.get().length > 0;
  const result = await viewA.exportImage({
    format: 'svg',
    bounds: selection ? 'selection' : 'content',
  });
  download('canvas.svg', result.svg as string, 'image/svg+xml');
  return `SVG ${result.width}×${result.height}${result.warnings.length > 0 ? ` (${result.warnings.length} warnings)` : ''}`;
});
ioAction('JSON', 'export-json', () => {
  const file = editorA.io.exportDocument({
    view: true,
    meta: { app: 'playground' },
    pendingAssets: 'keep',
  });
  download('canvas.icfile.json', editorA.io.stringify(file, { space: 2 }));
  return `JSON ${file.document.records.length} records`;
});
ioAction('Bundle', 'export-bundle', async () => {
  const { bundle, unembedded } = await editorA.io.exportBundle();
  download('canvas.icbundle.json', editorA.io.stringify(bundle));
  return `bundle ${Object.keys(bundle.assets).length} assets, ${unembedded.length} not embedded`;
});

const importInput = Object.assign(document.createElement('input'), {
  type: 'file',
  accept: '.json,application/json',
});
importInput.dataset.testid = 'import-file';
importInput.style.display = 'none';
const importMode = document.createElement('select');
importMode.dataset.testid = 'import-mode';
importMode.append(new Option('Replace', 'replace'), new Option('Merge', 'merge'));

async function importText(text: string, mode: 'replace' | 'merge'): Promise<string> {
  const parsed: unknown = JSON.parse(text);
  const isBundle =
    parsed !== null &&
    typeof parsed === 'object' &&
    Reflect.get(parsed, 'format') === 'interactive-canvas-bundle';
  const report = isBundle
    ? await editorA.io.importBundle(parsed, { mode })
    : editorA.io.importDocument(parsed, { mode });
  return `imported ${report.elements} elements (${report.mode}${report.pendingAssets.length > 0 ? `, ${report.pendingAssets.length} uploading` : ''})`;
}

importInput.addEventListener('change', () => {
  const file = importInput.files?.[0];
  importInput.value = '';

  if (file === undefined) {
    return;
  }

  void file
    .text()
    .then((text) => importText(text, importMode.value === 'merge' ? 'merge' : 'replace'))
    .then(
      (message) => (ioReadout.textContent = `IO: ${message}`),
      (error: unknown) =>
        (ioReadout.textContent = `IO: ${error instanceof Error ? error.message : String(error)}`),
    );
});
ioAction('Import…', 'import', () => {
  importInput.click();
  return 'choose a file';
});
ioPanel.append(importMode, importInput, ioReadout);

window.__canvasPlayground = {
  editorA,
  editorB,
  get viewA() {
    return viewA;
  },
  get viewB() {
    return viewB;
  },
  remountB,
  loadScene,
  mountDisposeCycles,
  importText,
};

void editorA.viewport.zoomToFit({ padding: 48 });
void editorB.viewport.zoomToFit({ padding: 48 });

interface PlaygroundHooks {
  readonly editorA: typeof editorA;
  readonly editorB: typeof editorB;
  readonly viewA: CanvasView;
  readonly viewB: CanvasView;
  remountB(options?: { readonly memoryBudget?: number }): CanvasView;
  loadScene(name?: string): void;
  mountDisposeCycles(count: number): number;
  importText(text: string, mode: 'replace' | 'merge'): Promise<string>;
}

declare global {
  interface Window {
    __canvasPlayground?: PlaygroundHooks;
  }
}
