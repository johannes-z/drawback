export {
  DefaultEditor,
  EditorRoot,
  type DefaultEditorComponents,
  type DefaultEditorProps,
  type DefaultEditorSlots,
} from './app/default-editor.js';
export {
  UiProvider,
  useResolvedTheme,
  useT,
  useUi,
  type ContextMenuRequest,
  type PanelId,
  type ResolvedTheme,
  type ThemeSetting,
  type UiContextValue,
  type UiProviderProps,
} from './stores/ui-context.js';
export {
  LANGUAGES,
  builtinMessages,
  createTranslator,
  en,
  loadMessages,
  needsMessages,
  type LanguageInfo,
  type MessageKey,
  type Messages,
  type Translate,
  type TranslateValues,
} from './lib/i18n.js';
export {
  byOrder,
  createUiRegistry,
  type ContextMenuContext,
  type ContextMenuItem,
  type IconComponent,
  type PropertyEditorOptions,
  type PropertyEditorProps,
  type ToolbarItem,
  type UiRegistry,
} from './lib/registry.js';
export { Icon, builtinIcons, type IconProps } from './components/icons.js';
export {
  Toolbar,
  ToolButton,
  ToolLockButton,
  type ToolButtonProps,
  type ToolbarProps,
} from './features/toolbar/toolbar.js';
export {
  GridControls,
  LaserButton,
  ScrollToContent,
  UndoRedo,
  ZenToggle,
  ZoomControls,
  type ZoomControlsProps,
} from './features/controls/controls.js';
export { PropertiesPanel } from './features/properties/properties.js';
export {
  CanvasPropertiesPanel,
  type CanvasPropertiesPanelProps,
  type GridPlacementOption,
} from './features/main-menu/canvas-properties.js';
export { LinkEditor } from './features/links/links.js';
export {
  CANVAS_PROPERTIES_COMMAND,
  COPY_AS_PNG_COMMAND,
  COPY_AS_SVG_COMMAND,
  COPY_AS_TEXT_COMMAND,
  COPY_ELEMENT_LINK_COMMAND,
  LINK_COMMAND,
  MINIMAP_COMMAND,
} from './lib/commands.js';
export { LayersPanel, type LayersPanelProps } from './features/layers/layers.js';
export {
  buildLayerRows,
  editorTreeSource,
  visibleRange,
  type BuildOptions,
  type ElementRow,
  type GroupRow,
  type LayerRow,
  type LayerTreeSource,
  type LayerTreeSourceNode,
  type TreeRow,
} from './features/layers/layers-tree.js';
export { CanvasCommands } from './features/canvas-commands/canvas-commands.js';
export {
  ContextMenu,
  builtinContextMenuItems,
  useContextMenuForCanvas,
  type BuiltinContextMenuState,
} from './features/context-menu/context-menu.js';
export { ExportDialog } from './features/export/export-dialog.js';
export { MainMenu, openFile, type MainMenuProps } from './features/main-menu/main-menu.js';
export { ShortcutsDialog } from './features/shortcuts/shortcuts-dialog.js';
export { Minimap, type MinimapProps } from './features/minimap/minimap.js';
export {
  ColorField,
  ColorPicker,
  Swatch,
  type ColorFieldProps,
  type ColorPickerProps,
} from './components/color-picker/color-picker.js';
export {
  FontFamilyField,
  FontPicker,
  QUICK_FONTS,
  fontRoleLabel,
  type FontFamilyFieldProps,
  type FontPickerProps,
} from './components/font-picker/font-picker.js';
export {
  COLOR_GRID,
  COLOR_SHADES,
  DEFAULT_SHADE,
  FILL_COLORS,
  STROKE_COLORS,
  familyColor,
  familyOf,
  normalizeHex,
  type ColorFamily,
  type ColorKind,
  type ShadedFamily,
} from './components/color-picker/colors.js';
export {
  Choice,
  Dialog,
  IconButton,
  Island,
  MenuItems,
  Popover,
  Section,
  formatShortcut,
  type ChoiceOption,
  type DialogProps,
  type IconButtonProps,
  type MenuEntry,
  type PopoverProps,
} from './components/primitives.js';
export { UiPlugins, type UiPluginFacet } from './lib/plugins.js';
