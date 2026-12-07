import {
  ROUND_CORNER_RADIUS,
  isImageElement,
  type AnyEditor,
  type ElementRecord,
  type JsonValue,
  type StyleKey,
} from '@drawback/core';
import {
  deepEqual,
  useActiveTool,
  useCommand,
  useEditor,
  useEditorValue,
  useSelectedElements,
  useStyleSummary,
} from '@drawback/react';
import type { ComponentType, CSSProperties, ReactNode } from 'react';
import type { PropertyEditorProps } from '../../lib/registry.js';
import { GeometryFields } from './geometry-fields.js';
import { FreedrawProperties } from './freedraw-properties.js';
import { LinearProperties } from './linear-properties.js';
import { LINK_COMMAND } from '../../lib/commands.js';
import { useUi } from '../../stores/ui-context.js';
import { Choice, IconButton, Island, Section } from '../../components/primitives.js';
import { ColorField } from '../../components/color-picker/color-picker.js';
import { FILL_COLORS, STROKE_COLORS } from '../../components/color-picker/colors.js';
import { FontFamilyField } from '../../components/font-picker/font-picker.js';

type StyleValues = Readonly<Partial<Record<StyleKey, JsonValue | undefined>>>;

interface StyleTarget {
  readonly keys: ReadonlySet<StyleKey>;
  readonly values: StyleValues;
  apply(key: StyleKey, value: JsonValue): void;
}

function useStyleTarget(): StyleTarget | undefined {
  const editor = useEditor();
  const selected = useSelectedElements();
  const summary = useStyleSummary();
  const tool = useActiveTool();
  const toolDefaults = useEditorValue(
    (current) =>
      current.elements.definitionOf(tool) === undefined
        ? undefined
        : {
            keys: current.styles.supportedKeys(tool),
            values: current.styles.defaults({ tool }),
          },
    { events: ['tool.change', 'style.defaults.change'], equals: deepEqual },
  );

  if (selected.length > 0) {
    const keys = new Set<StyleKey>();
    const values: Partial<Record<StyleKey, JsonValue | undefined>> = {};

    for (const [key, entry] of Object.entries(summary.keys) as [
      StyleKey,
      (typeof summary.keys)[StyleKey],
    ][]) {
      if (entry.state === 'unsupported') {
        continue;
      }

      keys.add(key);
      values[key] = entry.state === 'uniform' ? entry.value : undefined;
    }

    return {
      keys,
      values,
      apply: (key, value) => {
        editor.styles.apply(editor.selection.get(), { [key]: value });
        stickToolDefaults(editor, key, value);
      },
    };
  }

  if (toolDefaults === undefined) {
    return undefined;
  }

  return {
    keys: new Set(toolDefaults.keys),
    values: toolDefaults.values,
    apply: (key, value) => stickToolDefaults(editor, key, value),
  };
}

/** Like Excalidraw's current item opacity: every tool that creates elements takes it. */
function stickToolOpacity(editor: AnyEditor, opacity: number): void {
  for (const { id } of editor.tools.list()) {
    if (editor.elements.definitionOf(id) !== undefined) {
      editor.tools.setDefaults(id, { ...editor.tools.getDefaults(id), opacity });
    }
  }
}

function stickToolDefaults(editor: AnyEditor, key: StyleKey, value: JsonValue): void {
  for (const { id } of editor.tools.list()) {
    if (
      editor.elements.definitionOf(id) !== undefined &&
      editor.styles.supportedKeys(id).includes(key)
    ) {
      editor.styles.setDefaults({ [key]: value }, { tool: id });
    }
  }
}

const TEXT_TOOL = 'core.text';

const TEXT_KEYS = new Set<StyleKey>([
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'textAlign',
  'verticalAlign',
  'textColor',
  'lineHeight',
]);

/** Style keys with their own section when there is no selection (text color only for the text tool). */
const TOOL_PANEL_KEYS: readonly StyleKey[] = [
  'strokeColor',
  'fillColor',
  'fillStyle',
  'strokeWidth',
  'strokeStyle',
  'roughness',
  'cornerRadius',
  'startArrowhead',
  'fontFamily',
  'fontSize',
  'textAlign',
];

function asString(value: JsonValue | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function sloppinessOf(value: JsonValue | undefined): number | undefined {
  return typeof value === 'number' ? Math.min(2, Math.max(0, Math.round(value))) : undefined;
}

function asNumber(value: JsonValue | undefined): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

/** `value` in percent; `undefined` shows the mixed state. */
function OpacitySlider({
  value,
  onChange,
}: {
  readonly value: number | undefined;
  readonly onChange: (percent: number) => void;
}): ReactNode {
  const { t } = useUi();
  return (
    <label className="db-range">
      <input
        type="range"
        min={0}
        max={100}
        step={10}
        value={value ?? 100}
        style={{ '--db-range-fill': `${value ?? 100}%` } as CSSProperties}
        aria-label={t('properties.opacity')}
        data-testid="opacity"
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span>{value === undefined ? t('properties.mixed') : `${value}%`}</span>
    </label>
  );
}

function toOpacity(percent: number): number {
  return Math.max(0, Math.min(1, percent / 100));
}

function OpacityField({ elements }: { readonly elements: readonly ElementRecord[] }): ReactNode {
  const editor = useEditor();
  const values = new Set(elements.map((element) => element.opacity));
  // Every change commits right away, so the slider shows the elements' opacity directly.
  const value = values.size === 1 ? Math.round((elements[0]?.opacity ?? 1) * 100) : undefined;
  return (
    <OpacitySlider
      value={value}
      onChange={(percent) => {
        editor.transact(
          (transaction) => {
            for (const element of elements) {
              transaction.elements.update(element.id, { opacity: toOpacity(percent) });
            }
          },
          { label: 'Change opacity', mergeKey: 'ui.opacity' },
        );
        stickToolOpacity(editor, toOpacity(percent));
      }}
    />
  );
}

/** Opacity of the elements the active tool creates next. */
function ToolOpacityField({ tool }: { readonly tool: string }): ReactNode {
  const editor = useEditor();
  const opacity = useEditorValue((current) => current.tools.getDefaults(tool).opacity ?? 1, {
    events: ['tool.defaults.change'],
  });
  return (
    <OpacitySlider
      value={Math.round(opacity * 100)}
      onChange={(percent) => stickToolOpacity(editor, toOpacity(percent))}
    />
  );
}

function ActionButton({
  command,
  icon,
  label,
  args,
}: {
  readonly command: string;
  readonly icon: string;
  readonly label: string;
  readonly args?: unknown;
}): ReactNode {
  const state = useCommand(command, args);
  return (
    <IconButton
      icon={icon}
      label={label}
      shortcut={state.shortcuts}
      disabled={!state.enabled}
      onClick={() => state.run(args)}
      testId={`action-${command}${args === undefined ? '' : `-${JSON.stringify(args).replace(/\W+/g, '')}`}`}
    />
  );
}

function ElementActions({ elements }: { readonly elements: readonly ElementRecord[] }): ReactNode {
  const { t } = useUi();
  const count = elements.length;
  return (
    <>
      <Section title={t('properties.layers')}>
        <div className="db-row">
          <ActionButton
            command="core.sendToBack"
            icon="sendToBack"
            label={t('action.sendToBack')}
          />
          <ActionButton
            command="core.sendBackward"
            icon="sendBackward"
            label={t('action.sendBackward')}
          />
          <ActionButton
            command="core.bringForward"
            icon="bringForward"
            label={t('action.bringForward')}
          />
          <ActionButton
            command="core.bringToFront"
            icon="bringToFront"
            label={t('action.bringToFront')}
          />
        </div>
      </Section>
      {count > 1 && (
        <Section title={t('properties.align')}>
          <div className="db-row db-wrap">
            <ActionButton
              command="core.align"
              args={{ edge: 'left' }}
              icon="alignLeft"
              label={t('action.alignLeft')}
            />
            <ActionButton
              command="core.align"
              args={{ edge: 'center' }}
              icon="alignCenter"
              label={t('action.alignCenter')}
            />
            <ActionButton
              command="core.align"
              args={{ edge: 'right' }}
              icon="alignRight"
              label={t('action.alignRight')}
            />
            <ActionButton
              command="core.align"
              args={{ edge: 'top' }}
              icon="alignTop"
              label={t('action.alignTop')}
            />
            <ActionButton
              command="core.align"
              args={{ edge: 'middle' }}
              icon="alignMiddle"
              label={t('action.alignMiddle')}
            />
            <ActionButton
              command="core.align"
              args={{ edge: 'bottom' }}
              icon="alignBottom"
              label={t('action.alignBottom')}
            />
            {count > 2 && (
              <>
                <ActionButton
                  command="core.distribute"
                  args={{ axis: 'horizontal' }}
                  icon="distributeHorizontal"
                  label={t('action.distributeHorizontal')}
                />
                <ActionButton
                  command="core.distribute"
                  args={{ axis: 'vertical' }}
                  icon="distributeVertical"
                  label={t('action.distributeVertical')}
                />
              </>
            )}
          </div>
        </Section>
      )}
      <Section title={t('properties.actions')}>
        {/* Grouped like the toolbar: edit and grouping, then transform and element state. */}
        <div
          className="db-actions"
          data-testid="actions"
        >
          <div className="db-row">
            <ActionButton
              command="core.duplicate"
              icon="copy"
              label={t('action.duplicate')}
            />
            <ActionButton
              command="core.delete"
              icon="delete"
              label={t('action.delete')}
            />
            <div className="db-separator db-vertical" />
            <ActionButton
              command="core.group"
              icon="group"
              label={t('action.group')}
            />
            <ActionButton
              command="core.ungroup"
              icon="ungroup"
              label={t('action.ungroup')}
            />
          </div>
          <div className="db-row">
            <ActionButton
              command="core.flipHorizontal"
              icon="flipHorizontal"
              label={t('action.flipHorizontal')}
            />
            <ActionButton
              command="core.flipVertical"
              icon="flipVertical"
              label={t('action.flipVertical')}
            />
            <div className="db-separator db-vertical" />
            <ActionButton
              command="core.lock.toggle"
              icon="lock"
              label={t('action.lock')}
            />
            {count === 1 && (
              <ActionButton
                command={LINK_COMMAND}
                icon="link"
                label={t('link.edit')}
              />
            )}
            {count === 1 && elements.every(isImageElement) && (
              <ActionButton
                command="core.image.crop"
                icon="crop"
                label={t('action.crop')}
              />
            )}
          </div>
        </div>
      </Section>
    </>
  );
}

/**
 * The registered editors of the selection's types at one placement. A component registered for
 * several types shows once, with every selected element of those types.
 */
function CustomEditors({
  elements,
  placement,
}: {
  readonly elements: readonly ElementRecord[];
  readonly placement: 'start' | 'end';
}): ReactNode {
  const editor = useEditor();
  const { registry } = useUi();
  const groups = new Map<ComponentType<PropertyEditorProps>, ElementRecord[]>();
  for (const element of elements) {
    const Component = registry.propertyEditors.get(element.type);
    if (Component === undefined || registry.propertyEditors.placement(element.type) !== placement) {
      continue;
    }
    const group = groups.get(Component);
    if (group === undefined) groups.set(Component, [element]);
    else group.push(element);
  }
  return [...groups].map(([Component, handled]) => {
    const types = [...new Set(handled.map((element) => element.type))].join(' ');
    return (
      <div
        key={types}
        className="db-custom-editor"
        data-testid={`property-editor-${types}`}
      >
        <Component
          editor={editor}
          elements={handled}
        />
      </div>
    );
  });
}

/** Selection styles (or tool defaults), actions and custom editors; mixed values show none. */
export function PropertiesPanel(): ReactNode {
  const editor = useEditor();
  const { t } = useUi();
  const selected = useSelectedElements();
  const target = useStyleTarget();
  const tool = useActiveTool();

  // Without a selection only tool defaults show; skip the panel when none of them has a section.
  if (
    selected.length === 0 &&
    !(tool === TEXT_TOOL && target?.keys.has('textColor') === true) &&
    !TOOL_PANEL_KEYS.some((key) => target?.keys.has(key) === true)
  ) {
    return null;
  }

  const hasText =
    selected.length === 0 ||
    selected.some(
      (element) =>
        element.type === 'core.text' || (editor.text.layoutOf(element)?.text ?? '') !== '',
    );
  const has = (key: StyleKey) => target?.keys.has(key) === true && (!TEXT_KEYS.has(key) || hasText);
  const value = (key: StyleKey) => target?.values[key];
  const cornerRadius = asNumber(value('cornerRadius'));
  const set = (key: StyleKey) => (next: JsonValue) => target?.apply(key, next);
  const fillVisible = has('fillColor') && value('fillStyle') !== 'none';

  return (
    <Island
      className="db-properties"
      label={t('properties.label')}
      testId="properties-panel"
    >
      <div className="db-scroll">
        {selected.length > 1 && (
          <p className="db-caption">{t('properties.selected', { count: selected.length })}</p>
        )}
        <CustomEditors
          elements={selected}
          placement="start"
        />
        {has('textColor') && (selected.length > 0 || tool === TEXT_TOOL) && (
          <Section title={t('properties.textColor')}>
            <ColorField
              label={t('properties.textColor')}
              value={asString(value('textColor'))}
              palette={STROKE_COLORS}
              onChange={set('textColor')}
              testId="text-color"
            />
          </Section>
        )}
        {has('strokeColor') && (
          <Section title={t('properties.stroke')}>
            <ColorField
              label={t('properties.stroke')}
              value={asString(value('strokeColor'))}
              palette={STROKE_COLORS}
              onChange={set('strokeColor')}
              testId="stroke-color"
            />
          </Section>
        )}
        {has('fillColor') && (
          <Section title={t('properties.background')}>
            <ColorField
              label={t('properties.background')}
              value={value('fillStyle') === 'none' ? 'transparent' : asString(value('fillColor'))}
              palette={FILL_COLORS}
              kind="background"
              onChange={(color) => {
                if (color === 'transparent') {
                  target?.apply('fillStyle', 'none');
                  return;
                }

                target?.apply('fillColor', color);

                if (value('fillStyle') === 'none') {
                  target?.apply('fillStyle', 'solid');
                }
              }}
              testId="fill-color"
            />
          </Section>
        )}
        {fillVisible && has('fillStyle') && (
          <Section title={t('properties.fill')}>
            <Choice
              label={t('properties.fill')}
              value={asString(value('fillStyle'))}
              options={[
                { value: 'hachure', label: t('value.hachure'), icon: 'fillHachure' },
                { value: 'cross-hatch', label: t('value.cross-hatch'), icon: 'fillCrossHatch' },
                { value: 'solid', label: t('value.solid'), icon: 'fillSolid' },
              ]}
              onChange={set('fillStyle')}
              testId="fill-style"
            />
          </Section>
        )}
        {has('strokeWidth') && (
          <Section title={t('properties.strokeWidth')}>
            <Choice
              label={t('properties.strokeWidth')}
              value={asNumber(value('strokeWidth'))}
              options={[
                { value: 1, label: t('value.thin'), icon: 'strokeThin' },
                { value: 2, label: t('value.medium'), icon: 'strokeMedium' },
                { value: 4, label: t('value.bold'), icon: 'strokeBold' },
              ]}
              onChange={set('strokeWidth')}
              testId="stroke-width"
            />
          </Section>
        )}
        <FreedrawProperties />
        {has('strokeStyle') && (
          <Section title={t('properties.strokeStyle')}>
            <Choice
              label={t('properties.strokeStyle')}
              value={asString(value('strokeStyle'))}
              options={[
                {
                  value: 'solid',
                  label: t('value.solid'),
                  icon: 'strokeSolid',
                },
                {
                  value: 'dashed',
                  label: t('value.dashed'),
                  icon: 'strokeDashed',
                },
                {
                  value: 'dotted',
                  label: t('value.dotted'),
                  icon: 'strokeDotted',
                },
              ]}
              onChange={set('strokeStyle')}
              testId="stroke-style"
            />
          </Section>
        )}
        {has('roughness') && (
          <Section title={t('properties.sloppiness')}>
            <Choice
              label={t('properties.sloppiness')}
              value={sloppinessOf(value('roughness'))}
              options={[
                {
                  value: 0,
                  label: t('value.architect'),
                  icon: 'sloppinessArchitect',
                },
                {
                  value: 1,
                  label: t('value.artist'),
                  icon: 'sloppinessArtist',
                },
                {
                  value: 2,
                  label: t('value.cartoonist'),
                  icon: 'sloppinessCartoonist',
                },
              ]}
              onChange={set('roughness')}
              testId="sloppiness"
            />
          </Section>
        )}
        {has('cornerRadius') && (
          <Section title={t('properties.cornerRadius')}>
            <Choice
              label={t('properties.cornerRadius')}
              value={
                cornerRadius === undefined ? undefined : cornerRadius > 0 ? ROUND_CORNER_RADIUS : 0
              }
              options={[
                { value: 0, label: t('value.sharp'), icon: 'edgeSharp' },
                { value: ROUND_CORNER_RADIUS, label: t('value.round'), icon: 'edgeRound' },
              ]}
              onChange={set('cornerRadius')}
              testId="corner-radius"
            />
          </Section>
        )}
        <LinearProperties />
        {has('startArrowhead') && (
          <Section title={t('properties.arrowheads')}>
            {(['startArrowhead', 'endArrowhead'] as const).map((key) => (
              <Choice
                key={key}
                label={t(`properties.${key}`)}
                value={asString(value(key))}
                options={(['none', 'arrow', 'triangle', 'bar', 'circle'] as const).map((head) => ({
                  value: head,
                  label: t(`value.${head}`),
                  // Start heads point left, end heads right, as on the arrow itself.
                  icon: `arrowhead${key === 'startArrowhead' ? 'Start' : 'End'}${head.replace(/^./, (first) => first.toUpperCase())}`,
                }))}
                onChange={set(key)}
                testId={key}
              />
            ))}
          </Section>
        )}
        {has('fontFamily') && (
          <Section title={t('properties.fontFamily')}>
            <FontFamilyField
              value={asString(value('fontFamily'))}
              onChange={set('fontFamily')}
              testId="font-family"
            />
          </Section>
        )}
        {has('fontSize') && (
          <Section title={t('properties.fontSize')}>
            <Choice
              label={t('properties.fontSize')}
              value={asNumber(value('fontSize'))}
              options={[
                { value: 16, label: t('value.small'), glyph: 'S' },
                { value: 20, label: t('value.medium'), glyph: 'M' },
                { value: 28, label: t('value.large'), glyph: 'L' },
                { value: 36, label: t('value.extraLarge'), glyph: 'XL' },
              ]}
              onChange={set('fontSize')}
              testId="font-size"
            />
          </Section>
        )}
        {has('textAlign') && (
          <Section title={t('properties.textAlign')}>
            <Choice
              label={t('properties.textAlign')}
              value={asString(value('textAlign'))}
              options={[
                { value: 'left', label: t('value.left'), icon: 'textLeft' },
                {
                  value: 'center',
                  label: t('value.center'),
                  icon: 'textCenter',
                },
                { value: 'right', label: t('value.right'), icon: 'textRight' },
              ]}
              onChange={set('textAlign')}
              testId="text-align"
            />
          </Section>
        )}
        {selected.length === 0 && (
          <Section title={t('properties.opacity')}>
            <ToolOpacityField tool={tool} />
          </Section>
        )}
        {selected.length > 0 && (
          <>
            <Section title={t('properties.opacity')}>
              <OpacityField elements={selected} />
            </Section>
            <ElementActions elements={selected} />
            <CustomEditors
              elements={selected}
              placement="end"
            />
            <Section title={t('properties.geometry')}>
              <GeometryFields elements={selected} />
            </Section>
          </>
        )}
      </div>
    </Island>
  );
}
