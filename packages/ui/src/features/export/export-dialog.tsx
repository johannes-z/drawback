import { useCanvasView, useSelection } from '@drawback/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';

import { Dialog } from '../../components/primitives.js';
import { download } from '../../lib/download.js';

/** PNG/SVG export with a preview: format, selection only, background, grid, scale, padding. */
export function ExportDialog({ fileName = 'canvas' }: { readonly fileName?: string }): ReactNode {
  const view = useCanvasView();
  const selection = useSelection();
  const { t, isOpen, setOpen } = useUi();
  const open = isOpen('export');
  const [format, setFormat] = useState<'png' | 'svg'>('png');
  const [selectionOnly, setSelectionOnly] = useState(false);
  const [background, setBackground] = useState(true);
  const [grid, setGrid] = useState(false);
  const [scale, setScale] = useState(1);
  const [padding, setPadding] = useState(16);
  const [preview, setPreview] = useState<{ url: string; warnings: number } | undefined>(undefined);
  const onlySelected = selectionOnly && selection.length > 0;
  const options = useMemo(
    () => ({
      bounds: onlySelected ? ('selection' as const) : ('content' as const),
      padding,
      grid,
      ...(background ? {} : { background: 'transparent' as const }),
    }),
    [onlySelected, padding, grid, background],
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
          setPreview({ url, warnings: result.warnings.length });
        }
      })
      .catch(() => setPreview(undefined));
    return () => {
      cancelled = true;

      if (url !== undefined) {
        URL.revokeObjectURL(url);
      }
    };
  }, [open, view, options]);

  const save = async (): Promise<void> => {
    if (view === undefined) {
      return;
    }

    const result = await view.exportImage({ ...options, format, scale });

    if (format === 'svg') {
      download(`${fileName}.svg`, result.svg ?? '', 'image/svg+xml');
    } else if (result.blob !== undefined) {
      download(`${fileName}.png`, result.blob);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => setOpen('export', false)}
      title={t('export.title')}
      testId="export-dialog"
      wide
    >
      <div className="nx-export">
        <div className="nx-export-preview">
          {preview !== undefined && (
            <img
              src={preview.url}
              alt=""
              data-testid="export-preview"
            />
          )}
        </div>
        <div className="nx-fields">
          <label className="nx-field">
            <span>{t('export.format')}</span>
            <select
              value={format}
              data-testid="export-format"
              onChange={(event) => setFormat(event.target.value === 'svg' ? 'svg' : 'png')}
            >
              <option value="png">PNG</option>
              <option value="svg">SVG</option>
            </select>
          </label>
          <label className="nx-check">
            <input
              type="checkbox"
              checked={onlySelected}
              disabled={selection.length === 0}
              onChange={(event) => setSelectionOnly(event.target.checked)}
            />
            {t('export.selectionOnly')}
          </label>
          <label className="nx-check">
            <input
              type="checkbox"
              checked={background}
              data-testid="export-background"
              onChange={(event) => setBackground(event.target.checked)}
            />
            {t('export.background')}
          </label>
          <label className="nx-check">
            <input
              type="checkbox"
              checked={grid}
              onChange={(event) => setGrid(event.target.checked)}
            />
            {t('export.grid')}
          </label>
          <label className="nx-field">
            <span>{t('export.scale')}</span>
            <select
              value={scale}
              data-testid="export-scale"
              onChange={(event) => setScale(Number(event.target.value))}
            >
              <option value={1}>1×</option>
              <option value={2}>2×</option>
              <option value={3}>3×</option>
            </select>
          </label>
          <label className="nx-field">
            <span>{t('export.padding')}</span>
            <input
              type="number"
              min={0}
              max={200}
              value={padding}
              onChange={(event) => setPadding(Math.max(0, Number(event.target.value) || 0))}
            />
          </label>
          {preview !== undefined && preview.warnings > 0 && (
            <p className="nx-caption">{t('export.warnings', { count: preview.warnings })}</p>
          )}
          <button
            type="button"
            className="nx-primary"
            data-testid="export-download"
            onClick={() => void save()}
          >
            {t('export.download')}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
