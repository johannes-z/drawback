import { object, string } from 'valibot';
import { createEditor, defineElement, type ElementRecord } from '@drawback/core';
import {
  EditorProvider,
  EditorView,
  defineReactRenderer,
  useActiveTool,
  useCommand,
  useEditor,
  useHistoryState,
  useSelectedElements,
  useTools,
  useViewport,
} from '@drawback/react';
import {
  ContextMenu,
  EditorRoot,
  LayersPanel,
  Minimap,
  PropertiesPanel,
  UiProvider,
  createUiRegistry,
  useContextMenuForCanvas,
  type PropertyEditorProps,
} from '@drawback/ui';
import '@drawback/ui/styles.css';
import { createContext, use, useMemo, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

type NoteRecord = ElementRecord<'host.note', { readonly text: string }>;

const noteElement = defineElement({
  type: 'host.note',
  version: 1,
  schema: object({ text: string() }),
  defaults: () => ({ text: 'Note' }),
  geometry: {
    shape: (element) => ({
      kind: 'rect',
      x: 0,
      y: 0,
      width: element.w,
      height: element.h,
      cornerRadius: 4,
    }),
    filled: () => true,
  },
  describe: (element) => ({ label: `Note: ${(element.props as { text: string }).text}` }),
});

const Brand = createContext('none');

function NoteView({ element }: { readonly element: NoteRecord }): ReactNode {
  const brand = use(Brand);
  return (
    <div
      data-testid="note-view"
      data-brand={brand}
      style={{
        width: '100%',
        height: '100%',
        padding: 8,
        background: '#fff3bf',
        border: '1px solid #f08c00',
        borderRadius: 4,
        font: '13px system-ui',
        boxSizing: 'border-box',
      }}
    >
      {element.props.text}
    </div>
  );
}

const noteRenderer = defineReactRenderer<NoteRecord>('host.note', {
  draw(context, element, renderContext) {
    context.fillStyle = '#fff3bf';
    context.fill(renderContext.geometry.path);
    context.fillStyle = '#333';
    context.font = '13px system-ui';
    context.fillText(element.props.text, 8, 20);
  },
  view: NoteView,
});

function NoteProperties({ editor, elements }: PropertyEditorProps): ReactNode {
  const note = elements[0] as NoteRecord | undefined;
  return (
    <textarea
      key={note?.id}
      data-testid="note-text"
      defaultValue={note?.props.text ?? ''}
      onChange={(event) =>
        note !== undefined &&
        editor.elements.update(note.id, { props: { text: event.target.value } } as never)
      }
    />
  );
}

const editor = createEditor({ elements: [noteElement] });
editor.elements.create({ type: 'core.rectangle', x: 40, y: 40, w: 160, h: 100 });
editor.elements.create({
  type: 'host.note',
  x: 260,
  y: 60,
  w: 160,
  h: 80,
  props: { text: 'Remember the map' },
} as never);
editor.history.clear();

const registry = createUiRegistry();
registry.propertyEditors.register('host.note', NoteProperties);

function HostToolbar(): ReactNode {
  const host = useEditor();
  const tools = useTools();
  const active = useActiveTool();
  const history = useHistoryState();
  const undo = useCommand('core.undo');
  const redo = useCommand('core.redo');
  const viewport = useViewport();
  return (
    <nav
      className="host-toolbar"
      aria-label="Host tools"
      data-testid="host-toolbar"
    >
      {tools
        .filter((tool) => tool.available)
        .map((tool) => (
          <button
            key={tool.id}
            type="button"
            aria-pressed={active === tool.id}
            data-testid={`host-tool-${tool.id}`}
            onClick={() => host.tools.activate(tool.id)}
          >
            {tool.label ?? tool.id}
          </button>
        ))}
      <span className="spacer" />
      <button
        type="button"
        disabled={!history.canUndo}
        onClick={() => undo.run()}
        data-testid="host-undo"
      >
        Undo
      </button>
      <button
        type="button"
        disabled={!history.canRedo}
        onClick={() => redo.run()}
      >
        Redo
      </button>
      <button
        type="button"
        data-testid="host-add-note"
        onClick={() => {
          const id = host.elements.create({
            type: 'host.note',
            x: 80,
            y: 200,
            w: 160,
            h: 80,
            props: { text: 'New note' },
          } as never);
          host.selection.set([id]);
        }}
      >
        Add note
      </button>
      <output data-testid="host-zoom">{Math.round(viewport.zoom * 100)}%</output>
    </nav>
  );
}

function SelectionSummary(): ReactNode {
  const selected = useSelectedElements();
  return <p data-testid="host-selection">{selected.length} selected</p>;
}

function Board(): ReactNode {
  const onContextMenu = useContextMenuForCanvas();
  const options = useMemo(() => ({ renderers: [noteRenderer], onContextMenu }), [onContextMenu]);
  return (
    <EditorView
      options={options}
      className="host-board"
    />
  );
}

function App(): ReactNode {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  return (
    <Brand value="acme">
      <EditorProvider editor={editor}>
        <UiProvider
          registry={registry}
          theme="light"
          portalContainer={root}
        >
          <div className="host-layout">
            <HostToolbar />
            <main className="host-main">
              <EditorRoot
                ref={setRoot}
                className="host-editor"
              >
                <Board />
                <ContextMenu />
              </EditorRoot>
              <aside
                className="host-sidebar nx-editor"
                data-theme="light"
                data-testid="host-sidebar"
              >
                <SelectionSummary />
                <PropertiesPanel />
                <LayersPanel />
                <Minimap
                  width={240}
                  height={120}
                  renderers={[noteRenderer]}
                />
              </aside>
            </main>
          </div>
        </UiProvider>
      </EditorProvider>
    </Brand>
  );
}

const container = document.getElementById('root');

if (container === null) {
  throw new Error('Missing #root.');
}

createRoot(container).render(<App />);
window.__customUi = { editor };

declare global {
  interface Window {
    __customUi?: { readonly editor: typeof editor };
  }
}
