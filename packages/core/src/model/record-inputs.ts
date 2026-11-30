import type { AssetId, GroupId, LayerId } from './ids.js';
import type {
  AssetRecord,
  GroupRecord,
  JsonObject,
  LayerRecord,
  OrderKey,
  SettingsRecord,
} from './types.js';

export interface LayerCreateInput {
  readonly id?: LayerId;
  readonly name: string;
  readonly parentId?: LayerId;
  readonly order?: OrderKey;
  readonly hidden?: boolean;
  readonly locked?: boolean;
  readonly opacity?: number;
  readonly permissions?: JsonObject;
  readonly data?: JsonObject;
}

export interface LayerPatch {
  readonly name?: string;
  readonly parentId?: LayerId | undefined;
  readonly order?: OrderKey;
  readonly hidden?: boolean;
  readonly locked?: boolean;
  readonly opacity?: number;
  readonly permissions?: JsonObject | undefined;
  readonly data?: JsonObject | undefined;
}

export interface GroupCreateInput {
  readonly id?: GroupId;
  readonly name?: string;
  readonly parentId?: GroupId;
  readonly locked?: boolean;
  readonly permissions?: JsonObject;
  readonly data?: JsonObject;
}

export interface GroupPatch {
  readonly name?: string | undefined;
  readonly parentId?: GroupId | undefined;
  readonly locked?: boolean;
  readonly permissions?: JsonObject | undefined;
  readonly data?: JsonObject | undefined;
}

export interface TransactionLayersApi {
  create(input: LayerCreateInput): LayerId;
  update(id: LayerId, patch: LayerPatch): void;
  delete(id: LayerId): void;
  get(id: LayerId): LayerRecord | undefined;
}

export interface TransactionGroupsApi {
  create(input?: GroupCreateInput): GroupId;
  update(id: GroupId, patch: GroupPatch): void;
  delete(id: GroupId): void;
  get(id: GroupId): GroupRecord | undefined;
}

export interface AssetCreateInput {
  readonly id?: AssetId;
  readonly type?: string;
  readonly status?: 'ready' | 'pending';
  readonly src?: string;
  readonly mime?: string;
  readonly width?: number;
  readonly height?: number;
  readonly bytes?: number;
  readonly hash?: string;
  readonly data?: JsonObject;
}

export interface AssetPatch {
  readonly type?: string;
  readonly status?: 'ready' | 'pending';
  readonly src?: string | undefined;
  readonly mime?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly bytes?: number | undefined;
  readonly hash?: string | undefined;
  readonly data?: JsonObject | undefined;
}

export interface TransactionAssetsApi {
  create(input: AssetCreateInput): AssetId;
  update(id: AssetId, patch: AssetPatch): void;
  delete(id: AssetId): void;
  get(id: AssetId): AssetRecord | undefined;
}

export interface SettingsPatch {
  readonly grid?: JsonObject | undefined;
  readonly background?: string | undefined;
  readonly data?: JsonObject | undefined;
}

export interface TransactionSettingsApi {
  get(): SettingsRecord | undefined;
  /** Creates the settings record on first use. */
  update(patch: SettingsPatch): void;
}
