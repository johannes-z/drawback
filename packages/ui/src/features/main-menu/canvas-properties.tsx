import type { GridPlacement } from '@drawback/core';
import { useBackground, useEditor, useGrid, usePermission } from '@drawback/react';
import type { ReactNode } from 'react';
import { ColorField } from '../../components/color-picker/color-picker.js';
import { Choice, Section } from '../../components/primitives.js';
import { OpacitySlider, toOpacity } from '../../components/opacity-slider.js';
import { useUi } from '../../stores/ui-context.js';

const BACKGROUNDS = ['#ffffff', '#f8f9fa', '#f5faff', '#fffce8', '#fdf8f6', '#121212'];
const GRID_COLORS = ['#868e96', '#ced4da', '#343a40', '#a5d8ff', '#ffc9c9'];
const GRID_TYPES = [
  { value: 'none', icon: 'gridNone' },
  { value: 'square', icon: 'gridSquare' },
  { value: 'dot', icon: 'gridDot' },
  { value: 'hex-pointy', icon: 'gridHexPointy' },
  { value: 'hex-flat', icon: 'gridHexFlat' },
] as const;
const GRID_PLACEMENTS = [
  { value: 'background', icon: 'gridBelow' },
  { value: 'overlay', icon: 'gridAbove' },
] as const;

/** A grid placement the host offers in the canvas properties, with its label. */
export interface GridPlacementOption {
  readonly placement: GridPlacement;
  readonly label: string;
}

export interface CanvasPropertiesPanelProps {
  /** Replaces the Below/Above content switch with a list, e.g. to place the grid above a layer. */
  readonly gridPlacements?: readonly GridPlacementOption[];
}

const samePlacement = (a: GridPlacement, b: GridPlacement): boolean =>
  typeof a === 'object' && typeof b === 'object' ? a.aboveLayer === b.aboveLayer : a === b;

/** Shared canvas background and grid settings (grid visibility and snapping are view toggles). */
export function CanvasPropertiesPanel({ gridPlacements }: CanvasPropertiesPanelProps): ReactNode {
  const editor = useEditor();
  const { t } = useUi();
  const background = useBackground();
  const grid = useGrid();
  const canCanvas = usePermission('core.manage-canvas');
  const canGrid = usePermission('core.manage-grid');
  const type = grid.config.type;
  const placement = grid.config.placement ?? 'background';
  return (
    <div
      className="db-canvas-properties"
      data-testid="canvas-properties"
    >
      <Section title={t('canvas.background')}>
        <ColorField
          label={t('canvas.background')}
          value={background}
          palette={BACKGROUNDS}
          kind="background"
          disabled={!canCanvas}
          onChange={(color) => editor.document.setBackground(color)}
          testId="canvas-background"
        />
        {background !== undefined && (
          <button
            type="button"
            className="db-link"
            disabled={!canCanvas}
            onClick={() => editor.document.setBackground(undefined)}
          >
            {t('canvas.backgroundReset')}
          </button>
        )}
      </Section>
      <div className="db-menu-row">
        <span>{t('grid.label')}</span>
        <Choice
          label={t('grid.type')}
          value={type}
          disabled={!canGrid}
          options={GRID_TYPES.map(({ value, icon }) => ({
            value,
            icon,
            label: t(`grid.type.${value}`),
          }))}
          onChange={(value) =>
            value === 'none' ? editor.grid.clear() : editor.grid.set({ type: value })
          }
          testId="grid-type"
          segmented
        />
      </div>
      {type !== 'none' && (
        <>
          {gridPlacements !== undefined ? (
            <label className="db-field">
              <span>{t('grid.placement')}</span>
              <select
                value={gridPlacements.findIndex((option) =>
                  samePlacement(option.placement, placement),
                )}
                disabled={!canGrid}
                data-testid="grid-placement"
                onChange={(event) => {
                  const option = gridPlacements[Number(event.target.value)];
                  if (option !== undefined) editor.grid.set({ placement: option.placement });
                }}
              >
                <option
                  value={-1}
                  disabled
                  hidden
                />
                {gridPlacements.map((option, index) => (
                  <option
                    key={index}
                    value={index}
                  >
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            // A layer placement is set by the host, which owns its layers.
            typeof placement !== 'object' && (
              <div className="db-menu-row">
                <span>{t('grid.placement')}</span>
                <Choice
                  label={t('grid.placement')}
                  value={placement}
                  disabled={!canGrid}
                  options={GRID_PLACEMENTS.map(({ value, icon }) => ({
                    value,
                    icon,
                    label: t(`grid.placement.${value}`),
                  }))}
                  onChange={(next) => editor.grid.set({ placement: next })}
                  testId="grid-placement"
                  segmented
                />
              </div>
            )
          )}
          <label className="db-field">
            <span>{t('grid.size')}</span>
            <input
              type="number"
              min={1}
              max={1000}
              value={grid.config.size}
              disabled={!canGrid}
              data-testid="grid-size"
              onChange={(event) => {
                const size = Number(event.target.value);

                if (Number.isFinite(size) && size >= 1) {
                  editor.grid.set({ size });
                }
              }}
            />
          </label>
          <label className="db-field">
            <span>{t('grid.majorEvery')}</span>
            <input
              type="number"
              min={1}
              max={100}
              value={grid.config.majorEvery ?? 1}
              disabled={!canGrid}
              onChange={(event) => {
                const every = Math.round(Number(event.target.value));
                if (every >= 1 && every <= 100) {
                  editor.grid.set({ majorEvery: every });
                }
              }}
            />
          </label>
          <Section title={t('grid.opacity')}>
            <OpacitySlider
              label={t('grid.opacity')}
              testId="grid-opacity"
              value={Math.round(grid.config.opacity * 100)}
              onChange={(percent) =>
                editor.grid.set(
                  { opacity: toOpacity(percent) },
                  { label: 'Change grid opacity', mergeKey: 'ui.grid.opacity' },
                )
              }
            />
          </Section>
          <Section title={t('grid.color')}>
            <ColorField
              label={t('grid.color')}
              value={grid.config.color}
              palette={GRID_COLORS}
              disabled={!canGrid}
              onChange={(color) => editor.grid.set({ color, majorColor: undefined })}
              testId="grid-color"
            />
          </Section>
        </>
      )}
    </div>
  );
}
