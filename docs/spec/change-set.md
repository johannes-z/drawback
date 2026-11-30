# Change-set format v1

Change sets use format `interactive-canvas-changes`, `formatVersion: 1`, a transaction `id`, an `origin`, and an ordered array of operations.

```ts
type Operation =
  | { op: 'put'; record: DocumentRecord }
  | {
      op: 'patch';
      kind: RecordKind;
      id: string;
      set: Record<string, JsonValue | undefined>;
      unset?: string[];
      prev?: Record<string, JsonValue | undefined>;
    }
  | { op: 'delete'; kind: RecordKind; id: string; prev?: DocumentRecord };
```

`put` creates or replaces one full record. `patch` applies dotted object paths. Property removal is listed in `unset`, which survives JSON serialization; in memory, removed paths also appear in `set` with the value `undefined`. A path cannot be both set to a value and unset. `set` may be empty when `unset` is not. `kind` and `id` are immutable path roots. Array-index paths and `__proto__`, `constructor`, or `prototype` path segments are rejected. `prev` is included in locally produced changes for auditing and future rebase/history work; `sync.stripPreviousValues()` removes it before transmission.

`sync.applyChanges()` is atomic by default. A malformed record, invalid property path, missing required target, or broken document reference rejects the whole change set without changing records or revision. `partial: true` permits independent operations to be skipped with per-operation results. Missing targets default to `reject` for local origins and `skip` for remote origins; `onMissing` can override this.

The applied `origin` is retained in `document.change` notifications. Passing `options.origin` explicitly overrides the incoming origin; callers can use it to identify remote peers and prevent feedback loops. A bounded recent-ID set makes repeated transactions no-ops. `document.revision` is local and monotonic; global sequencing belongs to the host.

Remote changes are schema-validated and update the same normalized store as local transactions. There is no built-in transport, persistence, conflict resolution, or history policy in M1.

## M5 additions

- **Leaf paths.** Locally produced patches address object fields (`props`, `style`, `data`, `label`, `permissions`) at leaf level, e.g. `set: { "props.hp": 7 }`, up to six levels deep. Objects with keys that contain dots, are numeric, empty or unsafe are replaced as a whole. Arrays are atomic.
- **`previewId`.** Commits produced by interaction gestures carry the gesture id so receivers can drop the matching remote preview.
- **`queued` results.** `applyChanges` called while events are being dispatched returns `{ status: 'queued', id }`; the change is applied right after the dispatch and reported through `document.change` or `transaction.rejected`.
- **Derived binding ops (M6).** A local transaction that moves, resizes, rotates, flips or deletes a visible bind target also contains patches for its bound connectors (`props.points`, `x`/`y`/`w`/`h`, or `props.<end>.binding: null` on delete). Receivers apply them as-is and never re-derive. With `{ trust: 'checked' }`, connector ops that equal the local recomputation are accepted without connector permissions.
- **Derived text ops (M7).** A local transaction that changes `props.text`, `sizing`, a text style key or the size of a `core.text` element also contains its refit `w`/`h` (and `x` for centered or right-aligned auto text, `style.fontSize` after a corner resize, `props.sizing: 'fixed'` after a side resize). A change to `label.text`, a text style key or `w` of a labelled shape can add a larger `h`. Receivers apply these as-is and never re-measure; with `{ trust: 'checked' }`, `x`/`w`/`h` values that equal the local recomputation are accepted without `core.resize`. Text editing sessions commit with the session id as `previewId`.
- **Assets (M8).** Asset records travel as normal `put`/`patch`/`delete` ops; an upload result is a patch `{ status: 'ready', src, width?, height? }`. Runtime-only URLs (`blob:`, `data:`) are rejected. A local change to an asset's `width`/`height` or to an image's `assetId` adds derived patches of the affected images' `props.naturalWidth/naturalHeight` and clamped `props.crop`. Upload results are committed with history mode `amend`, which updates the record in the history entry that created it instead of adding an entry.
- **Settings (M9).** The settings record travels as `put`/`patch` ops on kind `settings`, id `document` (`grid`, `background` and `data` fields). Local writes need `core.manage-grid`, or `core.manage-canvas` for an op that only touches `background` (M11); remote ops are applied as-is unless `trust: 'checked'`.
- **Loads.** `document.load` emits one change set with origin `load` that is not subject to the operation limit, and resets the change log: `changesSince(revision)` for revisions before the load throws `RevisionUnavailableError`.
