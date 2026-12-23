import {
  DefaultEditor,
  createUiRegistry,
  type GridPlacementOption,
  type ThemeSetting,
} from '@drawback/ui';
import '@drawback/ui/styles.css';
import { StrictMode, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  CardProperties,
  HostContext,
  addSampleContent,
  createExampleEditor,
  renderers,
  type CardRecord,
} from './examples.js';

const editor = createExampleEditor();
const secondEditor = createExampleEditor();
addSampleContent(editor);
addSampleContent(secondEditor);

const registry = createUiRegistry();
registry.propertyEditors.register('example.card', CardProperties);
registry.contextMenu.register({
  id: 'example.card.reset',
  order: 350,
  group: 'edit',
  label: 'Reset counter',
  when: (context) => context.element?.type === 'example.card',
  run: (context) => {
    const card = context.element as CardRecord | undefined;

    if (card !== undefined) {
      context.editor.elements.runtime.set(card.id, { count: 0 });
    }
  },
});
registry.toolbar.register({
  id: 'example.pin-stamp',
  order: 650,
  render: () => (
    <button
      type="button"
      className="db-icon-button"
      aria-label="Drop a pin"
      title="Drop a pin"
      data-testid="tool-example-pin"
      onClick={() => {
        const visible = editor.viewport.visibleBounds();
        const id = editor.elements.create({
          type: 'example.pin',
          x: (visible.minX + visible.maxX) / 2 - 14,
          y: (visible.minY + visible.maxY) / 2 - 14,
          w: 28,
          h: 28,
          props: { label: 'Pin' },
        });
        editor.selection.set([id]);
      }}
    >
      📍
    </button>
  ),
});

const canvas = { renderers };
const baseLayer = secondEditor.layers.list()[0];
// The second editor shows how a host offers its own grid placements, here above its base layer.
const secondGridPlacements: readonly GridPlacementOption[] = [
  { placement: 'background', label: 'Below content' },
  ...(baseLayer === undefined
    ? []
    : [{ placement: { aboveLayer: baseLayer.id }, label: `Above ${baseLayer.name}` }]),
  { placement: 'overlay', label: 'Above content' },
];

function App(): ReactNode {
  const [theme, setTheme] = useState<ThemeSetting>('light');
  const [second, setSecond] = useState(false);
  return (
    <HostContext value="editor-app">
      <div style={{ display: 'flex', height: '100%' }}>
        <div
          style={{ flex: 1, minWidth: 0 }}
          data-testid="editor-a"
        >
          <DefaultEditor
            editor={editor}
            theme={theme}
            onThemeChange={setTheme}
            registry={registry}
            canvas={canvas}
            initialOpen={['layers']}
            onMount={() => void editor.viewport.zoomToFit({ padding: 120, maxZoom: 1 })}
            slots={{
              topRight: (
                <button
                  type="button"
                  className="db-pill"
                  data-testid="toggle-second"
                  onClick={() => setSecond((value) => !value)}
                >
                  {second ? 'Hide second editor' : 'Second editor'}
                </button>
              ),
            }}
          />
        </div>
        {second && (
          <div
            style={{ flex: 1, minWidth: 0, borderLeft: '1px solid #ddd' }}
            data-testid="editor-b"
          >
            <DefaultEditor
              editor={secondEditor}
              theme="dark"
              canvas={canvas}
              hidden={['minimap']}
              gridPlacements={secondGridPlacements}
              onMount={() => void secondEditor.viewport.zoomToFit({ padding: 120, maxZoom: 1 })}
            />
          </div>
        )}
      </div>
    </HostContext>
  );
}

const root = document.getElementById('root');

if (root === null) {
  throw new Error('Missing #root.');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

window.__defaultEditor = { editor, secondEditor, registry };

declare global {
  interface Window {
    __defaultEditor: {
      readonly editor: typeof editor;
      readonly secondEditor: typeof secondEditor;
      readonly registry: typeof registry;
    };
  }
}
