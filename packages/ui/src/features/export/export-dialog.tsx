import { toError } from '@drawback/core';
import { useCanvasView, useEditor, useSelection } from '@drawback/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';

import { Icon } from '../../components/icons.js';
import { Choice, Dialog } from '../../components/primitives.js';
import { download } from '../../lib/download.js';

/** PNG/SVG export with a preview: selection only, background, dark mode, grid, scale, padding, copy. */
export function ExportDialog({ fileName = 'canvas' }: { readonly fileName?: string }): ReactNode {
  const editor = useEditor();
  const view = useCanvasView();
  const selection = useSelection();
  const { t, theme, isOpen, setOpen } = useUi();
  const open = isOpen('export');
  const [name, setName] = useState(fileName);
  const [selectionOnly, setSelectionOnly] = useState(false);
  const [background, setBackground] = useState(true);
  // Follows the editor theme until toggled, like Excalidraw.
  const [darkChoice, setDarkChoice] = useState<boolean | undefined>(undefined);
  const dark = darkChoice ?? theme === 'dark';
  const [grid, setGrid] = useState(false);
  const [scale, setScale] = useState(1);
  const [padding, setPadding] = useState(16);
  const [preview, setPreview] = useState<
    { url: string; warnings: number; width: number; height: number } | undefined
  >(undefined);
  const onlySelected = selectionOnly && selection.length > 0;
  const options = useMemo(
    () => ({
      bounds: onlySelected ? ('selection' as const) : ('content' as const),
      padding,
      grid,
      ...(background ? {} : { background: 'transparent' as const }),
      ...(dark ? { theme: 'dark' as const } : {}),
    }),
    [onlySelected, padding, grid, background, dark],
  );

  useEffect(() => {
    if (!open || view === undefined) {
      return undefined;
    }

    let cancelled = false;
    let url: string | undefined;
    void view
      .exportImage({ ...options, format: 'png', scale: 0.5 })
      .then((result) => {
        if (!cancelled && result.blob !== undefined) {
          url = URL.createObjectURL(result.blob);
          setPreview({
            url,
            warnings: result.warnings.length,
            width: result.bounds.maxX - result.bounds.minX,
            height: result.bounds.maxY - result.bounds.minY,
          });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setPreview(undefined);
          editor.events.reportError(toError(error), 'export preview');
        }
      });
    return () => {
      cancelled = true;

      if (url !== undefined) {
        URL.revokeObjectURL(url);
      }
    };
  }, [open, editor, view, options]);

  const report = (error: unknown): void => editor.events.reportError(toError(error), 'export');
  const baseName = name.trim() === '' ? fileName : name.trim();

  const save = async (format: 'png' | 'svg'): Promise<void> => {
    if (view === undefined) {
      return;
    }

    const result = await view.exportImage({ ...options, format, scale });

    if (format === 'svg') {
      if (result.svg === undefined) {
        throw new Error('SVG export produced no markup.');
      }

      download(`${baseName}.svg`, result.svg, 'image/svg+xml');
    } else {
      if (result.blob === undefined) {
        throw new Error('PNG export produced no image.');
      }

      download(`${baseName}.png`, result.blob);
    }
  };

  const copy = (): void => {
    if (view === undefined) {
      return;
    }

    // A promise keeps Safari's clipboard write inside the user gesture.
    const blob = view.exportImage({ ...options, format: 'png', scale }).then((result) => {
      if (result.blob === undefined) {
        throw new Error('PNG export produced no image.');
      }

      return result.blob;
    });
    const written =
      typeof ClipboardItem === 'function' && navigator.clipboard !== undefined
        ? navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        : Promise.reject(new Error('This browser cannot copy images to the clipboard.'));
    written.catch(report);
  };

  const toggle = (
    label: string,
    checked: boolean,
    onChange: (checked: boolean) => void,
    testId?: string,
    disabled?: boolean,
  ): ReactNode => (
    <label className="db-export-row">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        className="db-switch"
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );

  return (
    <Dialog
      open={open}
      onClose={() => setOpen('export', false)}
      title={t('export.title')}
      testId="export-dialog"
      wide
    >
      <div className="db-export">
        <div className="db-export-left">
          <div className="db-export-preview">
            {preview !== undefined && (
              <img
                src={preview.url}
                alt=""
                data-testid="export-preview"
              />
            )}
            {preview !== undefined && (
              <span
                className="db-export-size"
                data-testid="export-size"
              >
                {Math.max(1, Math.ceil(preview.width * scale))} ×{' '}
                {Math.max(1, Math.ceil(preview.height * scale))} px
              </span>
            )}
          </div>
          <input
            className="db-export-name"
            value={name}
            aria-label={t('export.fileName')}
            data-testid="export-name"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="db-export-options">
          <div className="db-fields">
            {selection.length > 0 &&
              toggle(t('export.selectionOnly'), onlySelected, setSelectionOnly, 'export-selection')}
            {toggle(t('export.background'), background, setBackground, 'export-background')}
            {toggle(t('export.darkMode'), dark, setDarkChoice, 'export-dark')}
            {toggle(t('export.grid'), grid, setGrid, 'export-grid')}
            <div className="db-export-row">
              <span>{t('export.scale')}</span>
              <Choice
                label={t('export.scale')}
                value={scale}
                options={[1, 2, 3].map((value) => ({
                  value,
                  label: `${value}×`,
                  glyph: `${value}×`,
                }))}
                onChange={setScale}
                testId="export-scale"
                segmented
              />
            </div>
            <label className="db-export-row">
              <span>{t('export.padding')}</span>
              <input
                type="number"
                min={0}
                max={200}
                value={padding}
                data-testid="export-padding"
                onChange={(event) => setPadding(Math.max(0, Number(event.target.value) || 0))}
              />
            </label>
            {preview !== undefined && preview.warnings > 0 && (
              <p className="db-caption">{t('export.warnings', { count: preview.warnings })}</p>
            )}
          </div>
          <div className="db-export-actions">
            <button
              type="button"
              className="db-primary"
              data-testid="export-png"
              onClick={() => void save('png').catch(report)}
            >
              <Icon name="download" />
              PNG
            </button>
            <button
              type="button"
              className="db-primary"
              data-testid="export-svg"
              onClick={() => void save('svg').catch(report)}
            >
              <Icon name="download" />
              SVG
            </button>
            <button
              type="button"
              className="db-primary"
              data-testid="export-copy"
              onClick={copy}
            >
              <Icon name="copy" />
              {t('export.copy')}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
