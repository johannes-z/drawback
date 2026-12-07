import {
  ARROW_TYPE,
  LINE_TYPE,
  isArrowElbowed,
  isLinearClosed,
  isLinearCurved,
  linearWorldPoints,
  type AnyEditor,
  type ArrowType,
  type ElementRecord,
  type JsonObject,
} from '@drawback/core';
import {
  deepEqual,
  useActiveTool,
  useEditor,
  useEditorValue,
  useSelectedElements,
} from '@drawback/react';
import type { ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';
import { isJsonObject } from './json.js';
import { Choice, Section } from '../../components/primitives.js';

type Edge = 'sharp' | 'round';
type Outline = 'open' | 'closed';

function uniform<Value>(values: readonly Value[]): Value | undefined {
  const [first] = values;
  return values.every((value) => value === first) ? first : undefined;
}

function toolProps(editor: AnyEditor, toolId: string): JsonObject {
  const props = editor.tools.getDefaults(toolId).props;
  return isJsonObject(props) ? props : {};
}

function setToolProps(editor: AnyEditor, toolId: string, patch: JsonObject): void {
  if (!editor.tools.has(toolId)) {
    return;
  }

  const defaults = editor.tools.getDefaults(toolId);
  editor.tools.setDefaults(toolId, {
    ...defaults,
    props: { ...toolProps(editor, toolId), ...patch },
  });
}

function arrowTypeOf(element: ElementRecord): ArrowType {
  return isArrowElbowed(element) ? 'elbow' : isLinearCurved(element) ? 'curved' : 'sharp';
}

function toolArrowType(props: JsonObject): ArrowType {
  return props.elbowed === true ? 'elbow' : props.curved === true ? 'curved' : 'sharp';
}

/** Edge, polygon and arrow-type controls; without a selection they edit the tool defaults. */
export function LinearProperties(): ReactNode {
  const editor = useEditor();
  const { t } = useUi();
  const selected = useSelectedElements();
  const tool = useActiveTool();
  const toolDefaults = useEditorValue(
    (current) => ({ line: toolProps(current, LINE_TYPE), arrow: toolProps(current, ARROW_TYPE) }),
    { events: ['tool.defaults.change'], equals: deepEqual },
  );
  const editable = selected.filter(
    (element) =>
      !editor.elements.isLocked(element.id) && editor.permissions.can('core.resize', element.id),
  );
  const lines = editable.filter((element) => element.type === LINE_TYPE);
  const arrows = editable.filter((element) => element.type === ARROW_TYPE);
  const toolMode = selected.length === 0;
  const showLines = toolMode ? tool === LINE_TYPE : lines.length > 0;
  const showArrows = toolMode ? tool === ARROW_TYPE : arrows.length > 0;
  const polygonCandidates = lines.filter((element) => linearWorldPoints(element).length >= 3);
  const showPolygon =
    !toolMode && polygonCandidates.length > 0 && polygonCandidates.length === lines.length;

  if (!showLines && !showArrows) {
    return null;
  }

  const edge: Edge | undefined = toolMode
    ? toolDefaults.line.curved === false
      ? 'sharp'
      : 'round'
    : uniform(lines.map((element) => (isLinearCurved(element) ? 'round' : 'sharp')));
  const arrowType: ArrowType | undefined = toolMode
    ? toolArrowType(toolDefaults.arrow)
    : uniform(arrows.map(arrowTypeOf));
  const outline: Outline | undefined = uniform(
    lines.map((element) => (isLinearClosed(element) ? 'closed' : 'open')),
  );

  return (
    <>
      {showLines && (
        <Section title={t('properties.cornerRadius')}>
          <Choice
            label={t('properties.cornerRadius')}
            value={edge}
            options={[
              { value: 'sharp', label: t('value.sharp'), icon: 'edgeSharp' },
              { value: 'round', label: t('value.round'), icon: 'edgeRound' },
            ]}
            onChange={(next) => {
              const curved = next === 'round';

              if (lines.length > 0) {
                editor.linear.setCurved(
                  lines.map((element) => element.id),
                  curved,
                );
              }

              setToolProps(editor, LINE_TYPE, { curved });
            }}
            testId="line-edges"
          />
        </Section>
      )}
      {showPolygon && (
        <Section title={t('properties.polygon')}>
          <Choice
            label={t('properties.polygon')}
            value={outline}
            options={[
              { value: 'open', label: t('value.open'), icon: 'polyline' },
              { value: 'closed', label: t('value.closed'), icon: 'polygon' },
            ]}
            onChange={(next) =>
              editor.linear.setClosed(
                lines.map((element) => element.id),
                next === 'closed',
              )
            }
            testId="line-polygon"
          />
        </Section>
      )}
      {showArrows && (
        <Section title={t('properties.arrowType')}>
          <Choice
            label={t('properties.arrowType')}
            value={arrowType}
            options={[
              { value: 'sharp', label: t('value.sharp'), icon: 'arrowSharp' },
              { value: 'curved', label: t('value.curved'), icon: 'arrowCurved' },
              { value: 'elbow', label: t('value.elbow'), icon: 'arrowElbow' },
            ]}
            onChange={(next) => {
              if (arrows.length > 0) {
                editor.linear.setArrowType(
                  arrows.map((element) => element.id),
                  next,
                );
              }

              setToolProps(editor, ARROW_TYPE, {
                curved: next === 'curved',
                elbowed: next === 'elbow',
              });
            }}
            testId="arrow-type"
          />
        </Section>
      )}
    </>
  );
}
