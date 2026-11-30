import type { AnyEditor } from '@drawback/core';
import type { CanvasView } from '@drawback/canvas';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { PortalHost, PortalRegistry } from '../lib/portals.js';

export interface EditorContextValue {
  readonly editor: AnyEditor;
  /** The mounted canvas view, once an `<EditorView>` inside this provider has mounted. */
  readonly view: CanvasView | undefined;
  /** Called by `<EditorView>`; hosts rarely need it. */
  readonly setView: (view: CanvasView | undefined) => void;
  readonly portals: PortalRegistry;
}

export const EditorContext = createContext<EditorContextValue | undefined>(undefined);

export interface EditorProviderProps {
  readonly editor: AnyEditor;
  readonly children?: ReactNode;
}

/** Makes an editor (and its mounted view) available to hooks and components below it. */
export function EditorProvider({ editor, children }: EditorProviderProps): ReactNode {
  const [view, setView] = useState<CanvasView | undefined>(undefined);
  const portals = useMemo(() => new PortalRegistry(), []);
  const value = useMemo(() => ({ editor, view, setView, portals }), [editor, view, portals]);
  return (
    <EditorContext value={value}>
      {children}
      <PortalHost registry={portals} />
    </EditorContext>
  );
}

export function useEditorContext(): EditorContextValue {
  const context = useContext(EditorContext);

  if (context === undefined) {
    throw new Error('This component must be rendered inside an <EditorProvider>.');
  }

  return context;
}

/** The editor of the nearest `<EditorProvider>`. */
export function useEditor<Editor extends AnyEditor = AnyEditor>(): Editor {
  return useEditorContext().editor as Editor;
}

/** The mounted canvas view, or `undefined` before `<EditorView>` mounts. */
export function useCanvasView(): CanvasView | undefined {
  return useEditorContext().view;
}
