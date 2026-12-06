import {
  FREEDRAW_TOOL_ID,
  FREEDRAW_TYPE,
  freedrawVariability,
  type FreedrawVariability,
  type JsonObject,
  type JsonValue,
} from '@drawback/core';
import { useActiveTool, useEditor, useEditorValue, useSelectedElements } from '@drawback/react';
import type { ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';
import { isJsonObject } from './json.js';
import { Choice, Section } from '../../components/primitives.js';

function objectOf(value: JsonValue | undefined): JsonObject {
  return isJsonObject(value) ? value : {};
}

function isVariability(value: JsonValue | undefined): value is FreedrawVariability {
  return value === 'constant' || value === 'variable';
}

/** Pressure control like Excalidraw's: it sets the selected strokes and the freedraw tool default. */
export function FreedrawProperties(): ReactNode {
  const editor = useEditor();
  const { t } = useUi();
  const selected = useSelectedElements();
  const tool = useActiveTool();
  const toolVariability = useEditorValue(
    (current) => {
      const value = current.tools.has(FREEDRAW_TOOL_ID)
        ? objectOf(current.tools.getDefaults(FREEDRAW_TOOL_ID).props).variability
        : undefined;
      return isVariability(value) ? value : undefined;
    },
    { events: ['tool.defaults.change'] },
  );
  const strokes = selected.filter(
    (element) =>
      element.type === FREEDRAW_TYPE &&
      !editor.elements.isLocked(element.id) &&
      editor.permissions.can('core.edit.style', element.id),
  );
  const toolMode = selected.length === 0;

  if (toolMode ? tool !== FREEDRAW_TOOL_ID : strokes.length === 0) {
    return null;
  }

  const modes = new Set(strokes.map(freedrawVariability));
  // The tool draws constant strokes until a pen or this control sets a default.
  const value = toolMode
    ? (toolVariability ?? 'constant')
    : modes.size === 1
      ? [...modes][0]
      : undefined;

  const change = (variability: FreedrawVariability): void => {
    if (strokes.length > 0) {
      editor.transact(
        (transaction) => {
          for (const element of strokes) {
            transaction.elements.update(element.id, {
              props: { ...objectOf(element.props), variability },
            });
          }
        },
        { label: 'Change pressure' },
      );
    }

    if (editor.tools.has(FREEDRAW_TOOL_ID)) {
      const defaults = editor.tools.getDefaults(FREEDRAW_TOOL_ID);
      editor.tools.setDefaults(FREEDRAW_TOOL_ID, {
        ...defaults,
        props: { ...objectOf(defaults.props), variability },
      });
    }
  };

  return (
    <Section title={t('properties.pressure')}>
      <Choice
        label={t('properties.pressure')}
        value={value}
        options={[
          { value: 'constant', label: t('value.constant'), icon: 'pressureConstant' },
          { value: 'variable', label: t('value.variable'), icon: 'pressureVariable' },
        ]}
        onChange={change}
        testId="freedraw-pressure"
      />
    </Section>
  );
}
