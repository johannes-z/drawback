import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { act, type ReactNode } from 'react';
import type * as ReactDomClient from 'react-dom/client';
import type * as UiContext from '../src/stores/ui-context.js';
import type * as DefaultEditorModule from '../src/app/default-editor.js';

let ReactDom: typeof ReactDomClient;
let ui: typeof UiContext;
let app: typeof DefaultEditorModule;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  ReactDom = await import('react-dom/client');
  ui = await import('../src/stores/ui-context.js');
  app = await import('../src/app/default-editor.js');
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

type Ui = UiContext.UiContextValue;

/** Renders a UiProvider and exposes the latest context value plus a way to re-render it. */
function mount(props: { compact: boolean; initialOpen?: UiContext.PanelId[] }) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = ReactDom.createRoot(container);
  let latest: Ui | undefined;

  function Probe(): ReactNode {
    latest = ui.useUi();
    return null;
  }

  const render = (compact: boolean): void => {
    act(() =>
      root.render(
        <ui.UiProvider
          compact={compact}
          initialOpen={props.initialOpen ?? []}
        >
          <Probe />
          <app.EditorRoot>
            <span />
          </app.EditorRoot>
        </ui.UiProvider>,
      ),
    );
  };

  render(props.compact);
  return {
    container,
    current: (): Ui => {
      if (latest === undefined) {
        throw new Error('UiProvider did not render.');
      }

      return latest;
    },
    rerender: render,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function open(view: ReturnType<typeof mount>): string[] {
  const panels: UiContext.PanelId[] = ['layers', 'properties', 'shortcuts', 'export'];
  return panels.filter((panel) => view.current().isOpen(panel));
}

describe('UiProvider compact layout', () => {
  test('exposes the layout on the context and the editor root', () => {
    const view = mount({ compact: true });
    expect(view.current().compact).toBe(true);
    const root = view.container.querySelector('[data-testid="db-editor"]');
    expect(root?.getAttribute('data-layout')).toBe('compact');
    view.rerender(false);
    expect(view.current().compact).toBe(false);
    expect(root?.getAttribute('data-layout')).toBe('regular');
    view.unmount();
  });

  test('defaults to the regular layout', () => {
    const container = document.createElement('div');
    const root = ReactDom.createRoot(container);
    let compact: boolean | undefined;

    function Probe(): ReactNode {
      compact = ui.useUi().compact;
      return null;
    }

    act(() =>
      root.render(
        <ui.UiProvider>
          <Probe />
        </ui.UiProvider>,
      ),
    );
    expect(compact).toBe(false);
    act(() => root.unmount());
  });

  test('the layers panel a host opens initially stays closed on phones', () => {
    const view = mount({ compact: true, initialOpen: ['layers', 'shortcuts'] });
    expect(open(view)).toEqual(['shortcuts']);
    view.unmount();
  });

  test('switching to the compact layout closes open sheet panels', () => {
    const view = mount({ compact: false, initialOpen: ['layers'] });
    act(() => view.current().setOpen('properties', true));
    expect(open(view)).toEqual(['layers', 'properties']);
    view.rerender(true);
    expect(open(view)).toEqual([]);
    view.unmount();
  });

  test('in the compact layout the properties and layers panels replace each other', () => {
    const view = mount({ compact: true });
    act(() => view.current().setOpen('properties', true));
    expect(open(view)).toEqual(['properties']);
    act(() => view.current().setOpen('layers', true));
    expect(open(view)).toEqual(['layers']);
    act(() => view.current().setOpen('shortcuts', true));
    expect(open(view)).toEqual(['layers', 'shortcuts']);
    act(() => view.current().setOpen('layers', false));
    expect(open(view)).toEqual(['shortcuts']);
    view.unmount();
  });

  test('in the regular layout both panels can be open', () => {
    const view = mount({ compact: false });
    act(() => view.current().setOpen('properties', true));
    act(() => view.current().setOpen('layers', true));
    expect(open(view)).toEqual(['layers', 'properties']);
    view.unmount();
  });

  test('setOpen keeps its identity across layout changes, so effects using it do not re-run', () => {
    const view = mount({ compact: false });
    const setOpen = view.current().setOpen;
    view.rerender(true);
    expect(view.current().setOpen).toBe(setOpen);
    act(() => setOpen('properties', true));
    act(() => setOpen('layers', true));
    expect(open(view)).toEqual(['layers']);
    view.unmount();
  });

  test('leaving the compact layout keeps the open panel', () => {
    const view = mount({ compact: true });
    act(() => view.current().setOpen('layers', true));
    view.rerender(false);
    expect(open(view)).toEqual(['layers']);
    view.unmount();
  });
});
