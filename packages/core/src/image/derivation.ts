import { asAssetId, asElementId, type AssetId, type ElementId } from '../model/ids.js';
import { recordKey } from '../model/records.js';
import type { CommitDerivation } from '../tx/derivation.js';
import type { ImagesController } from './images.js';

/** Keeps image elements consistent with their assets (crop, natural size) on local commits. */
export function imageDerivation(images: ImagesController): CommitDerivation {
  return {
    id: 'images',
    derive: (context) => {
      const elementIds: ElementId[] = [];
      const assetIds: AssetId[] = [];

      for (const operation of context.operations) {
        const kind = operation.op === 'put' ? operation.record.kind : operation.kind;
        const id = operation.op === 'put' ? operation.record.id : operation.id;

        if (kind === 'element') {
          elementIds.push(asElementId(id));
        } else if (kind === 'asset') {
          assetIds.push(asAssetId(id));
        }
      }

      const keys: string[] = [];
      const assetOf = (id: AssetId) => {
        const record = context.record(recordKey('asset', id));
        return record?.kind === 'asset' ? record : undefined;
      };

      for (const id of images.affected(elementIds, assetIds)) {
        const element = context.element(id);

        if (element === undefined || !context.isKnown(element)) {
          continue;
        }

        const patch = images.normalize(element, assetOf);

        if (patch !== undefined) {
          context.updateElement(id, patch);
          keys.push(recordKey('element', id));
        }
      }

      return keys;
    },
  };
}
