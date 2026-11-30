import type { AssetId, DocumentId, ElementId, GroupId, LayerId } from './ids.js';

declare const orderKeyBrand: unique symbol;

export type OrderKey = string & { readonly [orderKeyBrand]: true };
export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export interface ElementRecord<Type extends string = string, Props extends JsonValue = JsonValue> {
  readonly kind: 'element';
  readonly id: ElementId;
  readonly type: Type;
  readonly typeVersion: number;
  readonly layerId: LayerId;
  readonly order: OrderKey;
  readonly groupId?: GroupId;
  /** The `core.frame` element that clips this element and moves it along. */
  readonly frameId?: ElementId;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rotation: number;
  readonly flipX: boolean;
  readonly flipY: boolean;
  readonly hidden: boolean;
  readonly locked: boolean;
  /** Resize keeps the aspect ratio (treated like `resize: 'uniform'`). */
  readonly aspectLocked?: boolean;
  readonly opacity: number;
  readonly name?: string;
  readonly style?: JsonObject;
  readonly label?: JsonValue;
  readonly link?: JsonValue;
  readonly refs?: readonly JsonValue[];
  readonly permissions?: JsonObject;
  readonly props: Props;
  readonly data?: JsonObject;
}

export interface LayerRecord {
  readonly kind: 'layer';
  readonly id: LayerId;
  readonly parentId?: LayerId;
  readonly order: OrderKey;
  readonly name: string;
  readonly hidden: boolean;
  readonly locked: boolean;
  readonly opacity: number;
  readonly permissions?: JsonObject;
  readonly data?: JsonObject;
}

export interface GroupRecord {
  readonly kind: 'group';
  readonly id: GroupId;
  readonly parentId?: GroupId;
  readonly name?: string;
  readonly locked: boolean;
  readonly permissions?: JsonObject;
  readonly data?: JsonObject;
}

export interface AssetRecord {
  readonly kind: 'asset';
  readonly id: AssetId;
  readonly type: string;
  readonly status: 'ready' | 'pending';
  readonly src?: string;
  readonly mime?: string;
  readonly width?: number;
  readonly height?: number;
  readonly bytes?: number;
  readonly hash?: string;
  readonly data?: JsonObject;
}

/** Document-wide settings; a singleton with id `document`. */
export interface SettingsRecord {
  readonly kind: 'settings';
  readonly id: 'document';
  readonly grid?: JsonObject;
  /** Canvas background color shared by everyone viewing the document. */
  readonly background?: string;
  readonly data?: JsonObject;
}

export type DocumentRecord =
  ElementRecord<string, JsonValue> | LayerRecord | GroupRecord | AssetRecord | SettingsRecord;

export type RecordKind = DocumentRecord['kind'];

export interface DocumentSnapshot {
  readonly format: 'interactive-canvas-document';
  readonly formatVersion: 1;
  readonly id: DocumentId;
  readonly meta?: JsonObject;
  readonly records: readonly DocumentRecord[];
  readonly types?: Readonly<Record<string, number>>;
}

export interface UnknownElement {
  readonly type: string;
  readonly record: ElementRecord;
}
