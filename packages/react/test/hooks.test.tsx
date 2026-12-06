import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createEditor, type AnyEditor } from '@drawback/core';
import { act, createContext, use, type ReactNode } from 'react';
import type * as ReactDomClient from 'react-dom/client';
import type * as Library from '../src/index.js';

let React: typeof ReactDomClient;
let library: typeof Library;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  React = await import('react-dom/client');
  library = await import('../src/index.js');
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

function render(editor: AnyEditor, node: ReactNode): { unmount(): void; container: HTMLElement } {
  const container = document.createElement('div');
  document.body.append(container);
  const root = React.createRoot(container);
  act(() => root.render(<library.EditorProvider editor={editor}>{node}</library.EditorProvider>));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('useEditorValue', () => {
  test('re-renders only when the selected value changes', () => {
    const editor = createEditor();
    let renders = 0;
    let seen: readonly string[] = [];

    function Probe(): ReactNode {
      renders += 1;
      seen = library.useSelection();
      return null;
    }

    const view = render(editor, <Probe />);
    expect(renders).toBe(1);
    let id = '' as ReturnType<typeof editor.elements.create>;
    act(() => {
      id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    });
    expect(renders).toBe(1);
    act(() => editor.selection.set([id]));
    expect(renders).toBe(2);
    expect(seen).toEqual([id]);
    act(() => editor.elements.update(id, { x: 50 }));
    expect(renders).toBe(2);
    view.unmount();
    act(() => editor.selection.clear());
    expect(renders).toBe(2);
    editor.dispose();
  });

  test('custom equality and event filters', () => {
    const editor = createEditor();
    let renders = 0;
    let zoom = 0;

    function Probe(): ReactNode {
      renders += 1;
      zoom = library.useEditorValue((current) => Math.round(current.viewport.get().zoom), {
        events: ['viewport.change'],
      });
      return null;
    }

    const view = render(editor, <Probe />);
    act(() => void editor.viewport.set({ zoom: 1.2 }));
    expect(renders).toBe(1);
    act(() => void editor.viewport.set({ zoom: 2 }));
    expect(renders).toBe(2);
    expect(zoom).toBe(2);
    view.unmount();
    editor.dispose();
  });

  test('useCommand follows canRun and runs the command', () => {
    const editor = createEditor();
    const states: boolean[] = [];
    let run: Library.CommandState['run'] | undefined;

    function Probe(): ReactNode {
      const undo = library.useCommand('core.undo');
      states.push(undo.enabled);
      run = undo.run;
      return <span data-label={undo.label}>{undo.shortcuts.join(',')}</span>;
    }

    const view = render(editor, <Probe />);
    expect(states.at(-1)).toBe(false);
    act(() => editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 }));
    expect(states.at(-1)).toBe(true);
    expect(view.container.querySelector('span')?.dataset.label).toBe('Undo');
    expect(view.container.textContent).toBe('Mod+Z');
    act(() => void run?.());
    expect(editor.elements.query()).toHaveLength(0);
    expect(states.at(-1)).toBe(false);
    view.unmount();
    editor.dispose();
  });
});

describe('React HTML views', () => {
  test('render through the provider portal registry with host context', async () => {
    const Theme = createContext('none');
    const editor = createEditor();
    const view = library.reactHtmlView<{ id: string } & never>(() => {
      const theme = use(Theme);
      return <b data-testid="card">{theme}</b>;
    });
    const registry = { current: undefined as unknown };

    function Mount(): ReactNode {
      const context = library.useEditorContext();
      registry.current = context.portals;
      return null;
    }

    const container = document.createElement('div');
    document.body.append(container);
    const root = React.createRoot(container);
    act(() =>
      root.render(
        <Theme value="dark">
          <library.EditorProvider editor={editor}>
            <Mount />
          </library.EditorProvider>
        </Theme>,
      ),
    );
    const canvasRoot = document.createElement('div');
    const host = document.createElement('div');
    canvasRoot.append(host);
    container.append(canvasRoot);
    const { attachPortalRegistry } = await import('../src/lib/portals.js');
    attachPortalRegistry(canvasRoot, registry.current as never);
    const handle = view.mount(host, { id: 'a' } as never, {} as never);
    await act(async () => {
      await Promise.resolve();
    });
    expect(host.textContent).toBe('dark');
    act(() => handle.unmount());
    expect(host.textContent).toBe('');
    act(() => root.unmount());
    editor.dispose();
  });
});
