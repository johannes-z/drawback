import {
  mountCanvas,
  type CanvasLiveOptions,
  type CanvasView,
  type MountCanvasOptions,
} from '@drawback/canvas';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react';
import { useEditorContext } from '../stores/editor-context.js';
import { attachPortalRegistry } from '../lib/portals.js';

export interface EditorViewProps {
  /** Mount options. Live options (background, grid, context menu) update without remounting. */
  readonly options?: MountCanvasOptions;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly ref?: Ref<CanvasView | null>;
  /** Called once the view is mounted and sized (e.g. to zoom to the content). */
  readonly onMount?: (view: CanvasView) => void;
  readonly children?: ReactNode;
}

function assignRef<Value>(ref: Ref<Value | null> | undefined, value: Value | null): void {
  if (typeof ref === 'function') {
    ref(value);
  } else if (ref !== null && ref !== undefined) {
    ref.current = value;
  }
}

/** Mounts the editor's canvas in a div filling its parent; children render on top. */
export function EditorView({
  options,
  className,
  style,
  ref,
  onMount,
  children,
}: EditorViewProps): ReactNode {
  const { editor, setView, portals } = useEditorContext();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<CanvasView | undefined>(undefined);
  // Mount-time inputs: read at mount without remounting the canvas when they change.
  const mountOptions = useEffectEvent(() => options ?? {});
  const mounted = useEffectEvent((view: CanvasView | null) => {
    assignRef(ref, view);

    if (view !== null) {
      onMount?.(view);
    }
  });

  useLayoutEffect(() => {
    const host = hostRef.current;

    if (host === null) {
      return undefined;
    }

    const view = mountCanvas(editor, host, mountOptions());
    const detach = attachPortalRegistry(view.root, portals);
    viewRef.current = view;
    setView(view);
    mounted(view);
    return () => {
      mounted(null);
      setView(undefined);
      viewRef.current = undefined;
      detach();
      view.dispose();
    };
  }, [editor, portals, setView]);

  const background = options?.background;
  const defaultBackground = options?.defaultBackground;
  const grid = options?.grid;
  const theme = options?.theme;
  const onContextMenu = options?.onContextMenu;

  useEffect(() => {
    const live: CanvasLiveOptions = {
      background,
      defaultBackground,
      grid,
      theme,
      onContextMenu,
    };
    viewRef.current?.setOptions(live);
  }, [background, defaultBackground, grid, theme, onContextMenu]);

  return (
    <div
      ref={hostRef}
      className={className}
      style={{ position: 'relative', width: '100%', height: '100%', ...style }}
      data-testid="editor-view"
    >
      {children}
    </div>
  );
}
