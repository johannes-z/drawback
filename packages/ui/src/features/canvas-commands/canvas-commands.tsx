import { toError } from '@drawback/core';
import type { AnyEditor } from '@drawback/core';
import { useCanvasView, useEditor } from '@drawback/react';
import { useEffect, useState, type ReactNode } from 'react';
import { Portal } from '../../components/primitives.js';
import { useUi } from '../../stores/ui-context.js';
import { useLatest } from '../../hooks/use-latest.js';
import {
  CANVAS_PROPERTIES_COMMAND,
  COPY_AS_PNG_COMMAND,
  COPY_AS_SVG_COMMAND,
  COPY_AS_TEXT_COMMAND,
  COPY_ELEMENT_LINK_COMMAND,
  MINIMAP_COMMAND,
} from '../../lib/commands.js';

function reportError(editor: AnyEditor, error: unknown, context: string): void {
  editor.events.reportError(toError(error), context);
}

const hasText = (text: string | undefined): text is string =>
  text !== undefined && text.trim() !== '';

/** Registers UI commands (copy as image or text, copy link, minimap, canvas settings). */
export function CanvasCommands(): ReactNode {
  const editor = useEditor();
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const view = useCanvasView();
  const { t, isOpen, setOpen, isHidden, compact } = useUi();
  // Not effect events: `canRun` also runs during render.
  const latest = useLatest({ view, isOpen, setOpen, isHidden, compact });
  const latestView = () => latest.current.view;
  const panels = () => latest.current;

  useEffect(() => {
    const exportable = (): boolean =>
      latestView() !== undefined && editor.elements.query().length > 0;
    const copy = (format: 'png' | 'svg'): void => {
      const current = latestView();

      if (current === undefined) {
        return;
      }

      const exported = current.exportImage({
        format,
        bounds: editor.selection.get().length > 0 ? 'selection' : 'content',
        padding: 10,
      });
      // A promise keeps Safari's clipboard write inside the user gesture.
      const type = format === 'png' ? 'image/png' : 'text/plain';
      const blob = exported.then((result) => {
        if (format === 'svg') {
          if (result.svg === undefined) {
            throw new Error('SVG export produced no markup.');
          }

          return new Blob([result.svg], { type });
        }

        if (result.blob === undefined) {
          throw new Error('PNG export produced no image.');
        }

        return result.blob;
      });
      const written =
        typeof ClipboardItem === 'function'
          ? navigator.clipboard.write([new ClipboardItem({ [type]: blob })])
          : format === 'svg'
            ? blob.then((value) => value.text()).then((text) => navigator.clipboard.writeText(text))
            : Promise.reject(new Error('This browser cannot copy images to the clipboard.'));
      written.catch((error: unknown) => reportError(editor, error, `command:ui.copyAs.${format}`));
    };
    const clipboardAvailable = (): boolean =>
      typeof navigator !== 'undefined' && navigator.clipboard !== undefined;
    const offs = [
      editor.commands.register(
        {
          id: COPY_AS_PNG_COMMAND,
          label: t('action.copyAsPng'),
          canRun: () => exportable() && clipboardAvailable() && typeof ClipboardItem === 'function',
          run: () => copy('png'),
        },
        { replace: true },
      ),
      editor.commands.register(
        {
          id: COPY_AS_SVG_COMMAND,
          label: t('action.copyAsSvg'),
          canRun: () => exportable() && clipboardAvailable(),
          run: () => copy('svg'),
        },
        { replace: true },
      ),
      editor.commands.register(
        {
          id: COPY_AS_TEXT_COMMAND,
          label: t('action.copyAsText'),
          canRun: () =>
            clipboardAvailable() &&
            editor.selection.get().some((id) => hasText(editor.text.layout(id)?.text)),
          run: () => {
            const selected = new Set(editor.selection.get());
            const text = editor.elements
              .inRenderOrder()
              .filter((element) => selected.has(element.id))
              .map((element) => editor.text.layoutOf(element)?.text)
              .filter(hasText)
              .join('\n');
            navigator.clipboard
              .writeText(text)
              .catch((error: unknown) =>
                reportError(editor, error, `command:${COPY_AS_TEXT_COMMAND}`),
              );
          },
        },
        { replace: true },
      ),
      editor.commands.register(
        {
          id: COPY_ELEMENT_LINK_COMMAND,
          label: t('action.copyElementLink'),
          canRun: () => {
            const [id, ...rest] = editor.selection.get();
            return (
              id !== undefined &&
              rest.length === 0 &&
              clipboardAvailable() &&
              editor.links.elementUrl(id) !== undefined
            );
          },
          run: () => {
            const [id] = editor.selection.get();
            const url = id === undefined ? undefined : editor.links.elementUrl(id);

            if (url !== undefined) {
              navigator.clipboard
                .writeText(url)
                .then(() => setNotice(t('toast.linkCopied')))
                .catch((error: unknown) =>
                  reportError(editor, error, `command:${COPY_ELEMENT_LINK_COMMAND}`),
                );
            }
          },
        },
        { replace: true },
      ),
      editor.commands.register(
        {
          id: MINIMAP_COMMAND,
          label: t('minimap.label'),
          // The compact layout has no minimap (like Excalidraw on phones).
          canRun: () => !panels().isHidden('minimap') && !panels().compact,
          run: () => panels().setOpen('minimap', !panels().isOpen('minimap')),
        },
        { replace: true },
      ),
      editor.commands.register(
        {
          id: CANVAS_PROPERTIES_COMMAND,
          label: t('action.canvasProperties'),
          canRun: () => !panels().isHidden('mainMenu'),
          // Canvas settings live in the main menu.
          run: () => panels().setOpen('mainMenu', !panels().isOpen('mainMenu')),
        },
        { replace: true },
      ),
      editor.input.keymap.bind('Shift+Alt+C', COPY_AS_PNG_COMMAND),
      editor.input.keymap.bind('Alt+/', CANVAS_PROPERTIES_COMMAND),
    ];
    return () => {
      for (const off of offs.reverse()) {
        off();
      }
    };
  }, [editor, t]);

  useEffect(() => {
    if (notice === undefined) {
      return;
    }

    const timer = setTimeout(() => setNotice(undefined), 2000);
    return () => clearTimeout(timer);
  }, [notice]);

  return notice === undefined ? null : (
    <Portal>
      <div
        className="db-toast db-toast-info"
        role="status"
        data-testid="ui-notice"
      >
        {notice}
      </div>
    </Portal>
  );
}
